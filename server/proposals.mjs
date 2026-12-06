import { randomUUID } from 'node:crypto';
import { validDate } from '../shared/domain.mjs';
import { fingerprint, ServiceError } from './repository.mjs';

const writable = new Set(['addTask', 'editTask', 'deleteTask', 'setWeeklyGoal', 'updateUserProfile']);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9:_-]{1,160}$/.test(value);
const validToolId = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const editableTaskFields = ['title', 'subject', 'scheduledDate', 'priority', 'description', 'phaseId', 'weekGoalId', 'completed'];
const profileFields = ['nickname', 'targetSchool', 'targetMajor', 'examDate', 'dailyStudyGoal'];
const select = (object, fields) =>
  Object.fromEntries(fields.filter(field => Object.hasOwn(object, field)).map(field => [field, object[field]]));

function invalidTool() {
  return new ServiceError('提案的工具参数无效，或目标记录已经删除。', 'AI_PROPOSAL_INVALID', 422);
}

function validateArgs(tool, fields) {
  const args = tool.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(field => !fields.includes(field))) {
    throw invalidTool();
  }
  for (const [field, value] of Object.entries(args)) {
    if (['taskId', 'goalId', 'phaseId', 'weekGoalId'].includes(field)) {
      if (!validId(value)) throw invalidTool();
    } else if (['scheduledDate', 'weekStartDate', 'examDate'].includes(field)) {
      if (!(field === 'examDate' && value === '') && !validDate(value)) throw invalidTool();
    } else if (field === 'priority') {
      if (!['high', 'medium', 'low'].includes(value)) throw invalidTool();
    } else if (field === 'dailyStudyGoal') {
      if (!Number.isFinite(value) || value < 0 || value > 24) throw invalidTool();
    } else if (field === 'dailyMinutes') {
      if (!Array.isArray(value) || value.length !== 7 || value.some(minutes => !Number.isFinite(minutes) || minutes < 0 || minutes > 1440)) {
        throw invalidTool();
      }
    } else if (field === 'completed') {
      if (typeof value !== 'boolean') throw invalidTool();
    } else if (typeof value !== 'string'
      || value.length > (({ description: 20000, subject: 100, nickname: 100 })[field] ?? 1000)) {
      throw invalidTool();
    }
  }
  return args;
}

function prepareTarget(repository, tool, proposalId, now) {
  if (tool.name === 'addTask') {
    const args = validateArgs(tool, editableTaskFields.filter(field => field !== 'completed'));
    if (!args.title?.trim() || !args.scheduledDate) throw invalidTool();
    return {
      entityType: 'tasks', entityId: `ai-task:${proposalId}`, action: 'create',
      payload: {
        subject: '其他', priority: 'medium', description: '', phaseId: null, weekGoalId: null,
        ...args, completed: false, subtasks: [], tags: [], sortOrder: Date.parse(now),
      },
    };
  }
  if (tool.name === 'editTask' || tool.name === 'deleteTask') {
    const deleting = tool.name === 'deleteTask';
    const args = validateArgs(tool, deleting ? ['taskId'] : ['taskId', ...editableTaskFields]);
    if (!args.taskId) throw invalidTool();
    const current = repository.record('tasks', args.taskId);
    const payload = select(args, editableTaskFields);
    if (!current || current.deletedAt || (!deleting && !Object.keys(payload).length) || payload.title?.trim() === '') throw invalidTool();
    return { entityType: 'tasks', entityId: args.taskId, action: deleting ? 'delete' : 'patch', payload, current };
  }
  if (tool.name === 'setWeeklyGoal') {
    const args = validateArgs(tool, ['goalId', 'title', 'weekStartDate', 'dailyMinutes', 'phaseId']);
    if (!args.title?.trim() || !args.weekStartDate || new Date(`${args.weekStartDate}T00:00:00Z`).getUTCDay() !== 1) throw invalidTool();
    const current = args.goalId ? repository.record('weekGoals', args.goalId) : null;
    if (current?.deletedAt) throw invalidTool();
    const payload = select(args, ['title', 'weekStartDate', 'dailyMinutes', 'phaseId']);
    if (!current) Object.assign(payload, { dailyMinutes: args.dailyMinutes ?? Array(7).fill(0), phaseId: args.phaseId ?? null });
    if (current?.subjectMinutes && args.dailyMinutes) {
      const sum = values => values.reduce((total, value) => total + value, 0);
      if (sum(Object.values(current.subjectMinutes)) !== sum(args.dailyMinutes)) payload.subjectMinutes = {};
    }
    return { entityType: 'weekGoals', entityId: args.goalId || `ai-week:${proposalId}`, action: current ? 'patch' : 'create', payload, current };
  }
  const args = validateArgs(tool, profileFields);
  if (!Object.keys(args).length || args.nickname?.trim() === '') throw invalidTool();
  const current = repository.record('profiles', 'main');
  if (current?.deletedAt) throw invalidTool();
  const defaults = { nickname: '学习者', targetSchool: '', targetMajor: '', examDate: null, dailyStudyGoal: 8, timezone: 'Asia/Shanghai', avatarHash: null };
  return { entityType: 'profiles', entityId: 'main', action: current ? 'patch' : 'create', payload: current ? args : { ...defaults, ...args }, current };
}

function readProposal(row) {
  if (!row) return null;
  return {
    ...JSON.parse(row.json),
    proposalId: row.id, opId: row.op_id, deviceId: row.device_id, serverEpoch: row.server_epoch,
    chatId: row.chat_id, turnId: row.turn_id, toolCallId: row.tool_call_id, proposalVersion: row.version,
    status: row.status,
  };
}

function publicProposal(proposal) {
  const { proposalId, opId, chatId, turnId, toolCallId, proposalVersion, status, serverEpoch, name, command, receipt, legacy, priorOpId } = proposal;
  return {
    proposalId, opId, chatId, turnId, toolCallId, proposalVersion, status, serverEpoch, name,
    entityType: command?.entityType, entityId: command?.entityId, action: command?.action,
    targetRevision: command?.baseRevision, targetLabel: proposal.targetLabel, payload: command?.payload,
    decision: proposal.decision ?? undefined, recordRevision: receipt?.revision, error: receipt?.error, legacy, priorOpId,
  };
}

function saveProposal(repository, proposal) {
  const { proposalId, opId, deviceId, serverEpoch, chatId, turnId, toolCallId, proposalVersion, status, ...data } = proposal;
  repository.db.prepare(`INSERT INTO ai_proposals(id,op_id,device_id,server_epoch,chat_id,turn_id,tool_call_id,version,status,json)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,status=excluded.status,json=excluded.json`)
    .run(proposalId, opId, deviceId, serverEpoch, chatId, turnId, toolCallId, proposalVersion, status, JSON.stringify(data));
}

function linkedTargets(repository, target) {
  const links = [];
  for (const [field, entityType] of [['phaseId', 'phases'], ['weekGoalId', 'weekGoals']]) {
    const entityId = Object.hasOwn(target.payload, field) ? target.payload[field] : target.current?.[field];
    if (!entityId || target.action === 'delete') continue;
    const record = repository.record(entityType, entityId);
    if (!record || record.deletedAt) throw invalidTool();
    links.push({ entityType, entityId, revision: record.revision });
  }
  return links;
}

const commandHash = proposal => fingerprint({
  command: proposal.command, linkedTargets: proposal.linkedTargets, serverEpoch: proposal.serverEpoch,
});

// The turn owner calls this synchronously inside the transaction saving the assistant message.
export function previewAIProposals(repository, deviceId, tools, { chatId, turnId, epoch, dependenciesByToolCallId = {} }) {
  repository.assertEpoch(epoch);
  if (!validId(chatId) || !validId(turnId) || !Array.isArray(tools) || tools.length > 12) throw invalidTool();
  if (!tools.length) return [];
  const identifiers = new Set();
  const existing = repository.db.prepare(`SELECT * FROM ai_proposals
    WHERE device_id=? AND server_epoch=? AND chat_id=? AND turn_id=? AND tool_call_id=?`);
  return tools.map(tool => {
    if (!writable.has(tool?.name) || !validToolId(tool.id) || identifiers.has(tool.id)) throw invalidTool();
    identifiers.add(tool.id);
    const dependsOn = Object.hasOwn(dependenciesByToolCallId, tool.id) ? dependenciesByToolCallId[tool.id] : [];
    const inputHash = fingerprint({ tool, dependsOn });
    const prior = readProposal(existing.get(deviceId, epoch, chatId, turnId, tool.id));
    if (prior) {
      if (prior.inputHash !== inputHash) throw new ServiceError('提案编号已用于另一条内容。', 'PROPOSAL_ID_REUSED', 409);
      return publicProposal(prior);
    }
    const proposalId = randomUUID(), opId = `proposal-op:${randomUUID()}`, occurredAt = new Date().toISOString();
    const target = prepareTarget(repository, tool, proposalId, occurredAt);
    const { entityType, entityId, action, payload, current } = target;
    const command = {
      opId, deviceId, entityType, entityId, action, payload, dependsOn,
      baseRevision: current?.revision ?? 0, changedFields: Object.keys(payload), occurredAt, clientSeq: 0,
    };
    repository.validateEnvelope(command, deviceId);
    const proposal = {
      proposalId, opId, deviceId, chatId, turnId, serverEpoch: epoch, toolCallId: tool.id,
      status: 'pending', proposalVersion: 1, name: tool.name, command, inputHash, linkedTargets: linkedTargets(repository, target),
      targetLabel: current?.title ?? current?.nickname ?? payload.title ?? payload.nickname,
    };
    proposal.commandHash = commandHash(proposal);
    saveProposal(repository, proposal);
    return publicProposal(proposal);
  });
}

function operationForRecord(repository, entityType, entityId, deviceId, requiredRevision) {
  return repository.db.prepare(`SELECT o.op_id, o.device_id, changed.value AS change
    FROM operations o, json_each(o.json,'$.changed') changed
    WHERE json_extract(changed.value,'$.entityType')=? AND json_extract(changed.value,'$.record.id')=?
      AND (? IS NULL OR o.device_id=?) AND (? IS NULL OR json_extract(changed.value,'$.record.revision')=?)
      AND json_extract(o.json,'$.status')='applied' ORDER BY o.rowid DESC LIMIT 1`)
    .get(entityType, entityId, deviceId, deviceId, requiredRevision, requiredRevision);
}

function identifyLegacyCreate(repository, tool, deviceId) {
  if (tool.name !== 'addTask' && (tool.name !== 'setWeeklyGoal' || tool.arguments?.goalId)) return undefined;
  const type = tool.name === 'addTask' ? 'tasks' : 'weekGoals';
  const id = `${type === 'tasks' ? 'ai-task' : 'ai-week'}:${tool.id}`;
  const known = operationForRecord(repository, type, id, deviceId, 1);
  if (!known || !tool.arguments || typeof tool.arguments !== 'object') return undefined;
  const { record } = JSON.parse(known.change);
  const fields = type === 'tasks' ? ['title', 'subject', 'scheduledDate', 'priority', 'description', 'phaseId', 'weekGoalId'] : ['title', 'weekStartDate', 'dailyMinutes', 'phaseId'];
  const proposed = select(tool.arguments, fields);
  if (!proposed.title || fingerprint(proposed) !== fingerprint(select(record, Object.keys(proposed)))) return undefined;
  return known.op_id;
}

function reconcileLegacy(repository, deviceId, serverEpoch, chatId) {
  const messages = repository.db.prepare(`SELECT json FROM records WHERE type='messages'
    AND json_extract(json,'$.chatId')=? AND json_extract(json,'$.deletedAt') IS NULL`)
    .all(chatId).map(row => JSON.parse(row.json));
  const resolved = new Set(messages.filter(message => message.role === 'tool').map(message => message.toolCallId));
  const matching = repository.db.prepare(`SELECT id FROM ai_proposals
    WHERE server_epoch=? AND chat_id=? AND tool_call_id=? AND turn_id NOT LIKE 'legacy:%' LIMIT 1`);
  const tracked = repository.db.prepare('SELECT id FROM ai_proposals WHERE id=?');
  for (const message of messages) {
    if (message.role !== 'assistant' || !Array.isArray(message.toolCalls)) continue;
    const candidates = message.toolCalls.filter(tool => writable.has(tool?.name) && validToolId(tool.id)
      && !tool.proposalId && !resolved.has(tool.id) && !matching.get(serverEpoch, chatId, tool.id));
    if (!candidates.length) continue;
    const owner = operationForRecord(repository, 'messages', message.id, null, 1)?.device_id;
    if (owner && owner !== deviceId) continue;
    for (const tool of candidates) {
      const proposalId = `legacy:${fingerprint([deviceId, serverEpoch, message.id, tool.id])}`;
      if (tracked.get(proposalId)) continue;
      const priorOpId = owner ? identifyLegacyCreate(repository, tool, deviceId) : undefined;
      saveProposal(repository, {
        proposalId, opId: `proposal-op:${randomUUID()}`, deviceId, chatId, serverEpoch,
        turnId: `legacy:${fingerprint(message.id)}`, toolCallId: tool.id, proposalVersion: 1,
        name: tool.name, status: priorOpId ? 'reconciled' : 'needs_review',
        legacy: true, priorOpId,
      });
    }
  }
}

export function listAIProposals(repository, deviceId, chatId) {
  if (!validId(chatId)) throw new ServiceError('会话编号无效。');
  return repository.transaction(() => {
    const serverEpoch = repository.getMeta('serverEpoch');
    reconcileLegacy(repository, deviceId, serverEpoch, chatId);
    const rows = repository.db.prepare(`SELECT * FROM ai_proposals WHERE device_id=? AND server_epoch=? AND chat_id=?
      ORDER BY rowid DESC`).all(deviceId, serverEpoch, chatId);
    return { proposals: rows.map(row => publicProposal(readProposal(row))) };
  });
}

function decideAIProposal(repository, deviceId, proposalId, input, hooks) {
  const { decision, expectedProposalVersion, serverEpoch } = input;
  if (Object.keys(input).some(key => !['decision', 'expectedProposalVersion', 'serverEpoch'].includes(key))
    || !['accept', 'reject'].includes(decision) || !Number.isSafeInteger(expectedProposalVersion) || expectedProposalVersion < 1) {
    throw new ServiceError('提案确认参数无效。', 'PROPOSAL_DECISION_INVALID', 400);
  }
  return repository.transaction(() => {
    repository.assertEpoch(serverEpoch);
    const proposal = readProposal(repository.db.prepare('SELECT * FROM ai_proposals WHERE id=? AND device_id=?').get(proposalId, deviceId));
    if (!proposal || proposal.serverEpoch !== serverEpoch) throw new ServiceError('找不到此设备的提案。', 'PROPOSAL_NOT_FOUND', 404);
    if (proposal.legacy) throw new ServiceError('请先核对旧记录，再请助手生成新提案。', 'PROPOSAL_LEGACY_REVIEW', 409);
    if (proposal.commandHash !== commandHash(proposal) || proposal.command?.deviceId !== deviceId || proposal.command?.opId !== proposal.opId) {
      throw new ServiceError('提案内容已变化，请重新生成提案。', 'PROPOSAL_COMMAND_CHANGED', 409);
    }
    if (!['pending', 'blocked'].includes(proposal.status)) {
      if (proposal.decision !== decision) {
        throw new ServiceError('这项提案已作出另一种决定。', 'PROPOSAL_DECISION_CONFLICT', 409, publicProposal(proposal));
      }
      return { proposal: publicProposal(proposal), firstCommit: false };
    }
    if (expectedProposalVersion !== proposal.proposalVersion) {
      throw new ServiceError('这项提案已更新，请重新核对。', 'PROPOSAL_VERSION_CHANGED', 409, publicProposal(proposal));
    }
    const command = proposal.command;
    let receipt;
    if (decision === 'reject') {
      receipt = repository.storeReceipt(deviceId, { opId: proposal.opId, status: 'cancelled', changed: [] }, command, proposalId);
    } else if (proposal.linkedTargets.some(link => repository.record(link.entityType, link.entityId)?.revision !== link.revision)) {
      receipt = repository.storeReceipt(deviceId, {
        opId: proposal.opId, status: 'conflict', changed: [],
        error: { code: 'PROPOSAL_TARGET_CHANGED', message: '提案引用的记录已经变化，请重新生成提案。' },
      }, command, proposalId);
    } else {
      receipt = repository.applyInside(command, deviceId, {
        proposalId, beforeReceipt: hooks?.beforeProposalReceipt && (result => hooks.beforeProposalReceipt(proposal, result)),
      });
    }
    proposal.status = receipt.status === 'duplicate' ? 'applied' : receipt.status;
    proposal.receipt = receipt;
    if (receipt.status !== 'blocked') {
      proposal.proposalVersion += 1;
      proposal.decision = decision;
    }
    saveProposal(repository, proposal);
    return { proposal: publicProposal(proposal), firstCommit: true };
  });
}

export async function handleAIProposals({ route, request, response, repository, device, url, json, jsonBody, scheduleBackup, proposalHooks }) {
  if (route === '/ai/proposals' && request.method === 'GET') {
    return json(response, 200, listAIProposals(repository, device.deviceId, url.searchParams.get('chatId')));
  }
  const match = route.match(/^\/ai\/proposals\/([a-zA-Z0-9:_-]{1,160})\/decision$/);
  if (!match || request.method !== 'POST') throw new ServiceError('找不到提案接口。', 'NOT_FOUND', 404);
  const { proposal, firstCommit } = decideAIProposal(repository, device.deviceId, match[1], await jsonBody(request, 8192), proposalHooks);
  if (firstCommit && proposal.status === 'applied') {
    scheduleBackup();
    proposalHooks?.afterProposalCommit?.(proposal, response);
  }
  if (response.destroyed) return;
  if (proposal.status === 'conflict') {
    return json(response, 409, { code: proposal.error.code, message: proposal.error.message, details: proposal });
  }
  return json(response, 200, proposal);
}
