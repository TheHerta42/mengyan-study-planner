import React, { useEffect, useState } from 'react';
import { store } from './client-store.js';

const actions = {
  addTask: '添加任务', editTask: '修改任务', deleteTask: '删除任务',
  setWeeklyGoal: '设置周目标', updateUserProfile: '更新个人资料',
};
const fieldLabels = {
  title: '标题', subject: '科目', scheduledDate: '计划日期', description: '说明', priority: '优先级',
  phaseId: '关联阶段', weekGoalId: '关联周目标', completed: '完成状态', weekStartDate: '周起始日',
  dailyMinutes: '每日分钟数', subjectMinutes: '学科分钟分配', nickname: '昵称', targetSchool: '目标院校',
  targetMajor: '目标专业', examDate: '考试日期', dailyStudyGoal: '每日学习目标（小时）',
};
const statusText = {
  applied: '已保存到真实记录', cancelled: '已取消，未修改记录',
  conflict: '目标已经变化，请重新生成提案',
  rejected: '记录未保存，请重新检查提案', blocked: '请在前置操作完成后重试',
  needs_review: '此旧提案需要核对原记录。如仍需修改，请生成新提案。',
  reconciled: '已核对旧回执，原操作已经保存。',
};
const terminal = proposal => !['pending', 'blocked'].includes(proposal.status);
const localKey = id => `study-proposal-decision:${id}`;

function displayValue(key, value) {
  if (key === 'priority') return { high: '高', medium: '中', low: '低' }[value] ?? value;
  if (typeof value === 'boolean') return value ? '已完成' : '待完成';
  if (Array.isArray(value)) return value.join(' / ');
  if (key === 'subjectMinutes') return '清空旧学科分配';
  return value ?? '无';
}

async function submitDecision(proposal, saved, signal) {
  try {
    const decided = await store.api(`ai/proposals/${encodeURIComponent(proposal.proposalId)}/decision`, {
      method: 'POST',
      body: { decision: saved.decision, expectedProposalVersion: saved.version, serverEpoch: saved.serverEpoch },
      signal,
    });
    if (terminal(decided)) await store.setLocal(localKey(decided.proposalId), undefined);
    if (decided.status === 'applied') void store.sync();
    return decided;
  } catch (error) {
    if (error.code === 'EPOCH_CHANGED') await store.setLocal(localKey(proposal.proposalId), undefined);
    if (error.details?.proposalId === proposal.proposalId) {
      if (terminal(error.details)) await store.setLocal(localKey(proposal.proposalId), undefined);
      return error.details;
    }
    throw error;
  }
}

async function recoverDecision(proposal, signal) {
  const saved = await store.getLocal(localKey(proposal.proposalId));
  if (!saved || signal.aborted) return proposal;
  if (saved.opId !== proposal.opId || saved.serverEpoch !== proposal.serverEpoch) {
    await store.setLocal(localKey(proposal.proposalId), undefined);
    return proposal;
  }
  try {
    await store.api(`operations/${encodeURIComponent(saved.opId)}`, { signal });
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  // The server returns the same terminal decision even when the original response was lost.
  if (signal.aborted) return proposal;
  if (!terminal(proposal) && saved.version !== proposal.proposalVersion) {
    await store.setLocal(localKey(proposal.proposalId), undefined);
    return proposal;
  }
  return submitDecision(proposal, saved, signal);
}

export function StudyProposals({ chatId, enabled = true, refreshKey }) {
  const [proposals, setProposals] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    void (async () => {
      try {
        const result = await store.api(`ai/proposals?chatId=${encodeURIComponent(chatId)}`, { signal });
        if (signal.aborted) return;
        setProposals(result.proposals);
        for (const proposal of result.proposals) {
          const recovered = await recoverDecision(proposal, signal);
          if (signal.aborted) return;
          if (recovered !== proposal) setProposals(current => current.map(item => item.proposalId === recovered.proposalId ? recovered : item));
        }
      } catch (failure) {
        if (!signal.aborted) setError(failure.message);
      }
    })();
    return () => controller.abort();
  }, [chatId, enabled, refreshKey]);

  async function decide(proposal, decision) {
    setBusy(proposal.proposalId);
    setError('');
    try {
      const saved = { decision, version: proposal.proposalVersion, opId: proposal.opId, serverEpoch: proposal.serverEpoch };
      await store.setLocal(localKey(proposal.proposalId), saved);
      const updated = await submitDecision(proposal, saved);
      setProposals(current => current.map(item => item.proposalId === updated.proposalId ? updated : item));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(null);
    }
  }

  const active = proposals.filter(proposal => proposal.chatId === chatId);
  if (!active.length && !error) return null;
  return <section aria-label="待核对的学习提案">
    {error && <p className="banner warning" role="alert">{error}</p>}
    {active.map(proposal => {
      const fields = Object.entries(proposal.payload || {}).filter(([key]) => Object.hasOwn(fieldLabels, key));
      return <article className="tool-proposal" data-proposal-id={proposal.proposalId} data-operation-id={proposal.opId} key={proposal.proposalId}>
        <strong>{actions[proposal.name] || '学习记录提案'}</strong>
        {proposal.targetLabel && <p>{proposal.targetLabel}</p>}
        {!!fields.length && <div className="record-preview"><dl>
          {fields.map(([key, value]) => <div key={key}><dt>{fieldLabels[key]}</dt><dd>{displayValue(key, value)}</dd></div>)}
        </dl></div>}
        {statusText[proposal.status] && <p className="tool-result" role="status">{proposal.error?.message || statusText[proposal.status]}</p>}
        {!terminal(proposal) && <div className="card-links">
          <button className="button" type="button" disabled={!enabled || !!busy} onClick={() => decide(proposal, 'accept')}>确认修改</button>
          <button className="button secondary" type="button" disabled={!enabled || !!busy} onClick={() => decide(proposal, 'reject')}>取消</button>
        </div>}
      </article>;
    })}
  </section>;
}
