import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ServiceError } from './repository.mjs';

const CONFIG_KEY = 'private:ai-config';
const CREDENTIAL_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function transform(operation, bytes) {
  if (process.platform !== 'win32') {
    throw new ServiceError('此系统未提供梦研的本机密钥存储。', 'AI_CREDENTIAL_UNAVAILABLE', 503);
  }
  // Send values through a private input pipe, never process arguments or the environment.
  const script = `
    $ErrorActionPreference = 'Stop'
    try {
      Add-Type -AssemblyName System.Security
      $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
      $entropy = [Text.Encoding]::UTF8.GetBytes('Mengyan.AiConfig.v1')
      $value = [Security.Cryptography.ProtectedData]::${operation}($bytes, $entropy,
        [Security.Cryptography.DataProtectionScope]::CurrentUser)
      [Console]::Out.Write([Convert]::ToBase64String($value))
    } catch {
      [Console]::Error.WriteLine('DPAPI:' + $_.Exception.GetBaseException().HResult)
      exit 1
    }`;
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32',
    'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    input: bytes.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 64 * 1024,
  });
  const output = result.stdout?.trim() || '';
  if (result.status !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(output)) {
    const hresult = /^DPAPI:(-?\d+)\r?$/m.exec(result.stderr || '')?.[1];
    throw new ServiceError('无法访问当前 Windows 用户的本机密钥存储。', 'AI_CREDENTIAL_UNAVAILABLE', 503,
      hresult ? { windowsHresult: `0x${(Number(hresult) >>> 0).toString(16).toUpperCase()}` } : undefined);
  }
  return Buffer.from(output, 'base64');
}

function readStored(repository) {
  const raw = repository.getMeta(CONFIG_KEY);
  try {
    const value = JSON.parse(raw || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid config');
    return { raw, value };
  } catch {
    throw new ServiceError('AI 配置无法读取，请在 PC 重新保存。', 'AI_CONFIG_INVALID', 422);
  }
}

function credentialPath(repository, ref) {
  if (typeof ref !== 'string' || !CREDENTIAL_ID.test(ref)) {
    throw new ServiceError('本机密钥引用无效，请重新录入。', 'AI_CREDENTIAL_INVALID', 422);
  }
  return path.join(repository.dataDir, 'credentials', `${ref}.dpapi`);
}

function readCredential(repository, ref) {
  try {
    const encrypted = readFileSync(credentialPath(repository, ref));
    return transform('Unprotect', encrypted).toString('utf8');
  } catch {
    throw new ServiceError('无法读取本机模型密钥，请在设置重新录入。', 'AI_CREDENTIAL_READ_FAILED', 422);
  }
}

function removeCredential(repository, ref) {
  if (typeof ref !== 'string' || !CREDENTIAL_ID.test(ref)) return;
  try { unlinkSync(credentialPath(repository, ref)); }
  catch (error) {
    if (error.code !== 'ENOENT') console.warn('[mengyan] 无法清理旧的受保护密钥。');
  }
}

function prepareCredential(repository, apiKey) {
  const ref = randomUUID();
  const filename = credentialPath(repository, ref);
  let created = false;
  try {
    const encrypted = transform('Protect', Buffer.from(apiKey, 'utf8'));
    mkdirSync(path.dirname(filename), { recursive: true });
    const descriptor = openSync(filename, 'wx', 0o600);
    created = true;
    try {
      writeFileSync(descriptor, encrypted);
      fsyncSync(descriptor);
    } finally { closeSync(descriptor); }
    if (readCredential(repository, ref) !== apiKey) throw new Error('Credential read-back mismatch');
    return ref;
  } catch (error) {
    if (created) removeCredential(repository, ref);
    throw new ServiceError('本机模型密钥写入或回读失败，请检查 Windows 用户资料。', 'AI_CREDENTIAL_WRITE_FAILED', 503,
      error.details);
  }
}

function commitConfiguration(repository, stored, next, newRef) {
  try {
    repository.transaction(() => {
      if (repository.getMeta(CONFIG_KEY) !== stored.raw) {
        throw new ServiceError('模型配置已在另一窗口修改，请重新加载。', 'AI_CONFIG_CONFLICT', 409);
      }
      repository.setMeta(CONFIG_KEY, JSON.stringify(next));
    });
  } catch (error) {
    removeCredential(repository, newRef);
    throw error;
  }
  if (stored.value.credentialRef !== next.credentialRef) removeCredential(repository, stored.value.credentialRef);
}

export function configuration(repository) {
  const stored = readStored(repository);
  const { baseURL, model, credentialRef, apiKey } = stored.value;
  if (credentialRef) return { baseURL, model, apiKey: readCredential(repository, credentialRef) };
  if (typeof apiKey === 'string' && apiKey) {
    try {
      const ref = prepareCredential(repository, apiKey);
      commitConfiguration(repository, stored, { baseURL, model, credentialRef: ref }, ref);
    } catch (error) {
      // Existing users keep their working configuration if migration cannot write and verify it.
      if (error.code !== 'AI_CREDENTIAL_WRITE_FAILED') throw error;
      console.warn('[mengyan] 已保留旧模型配置，下次使用时重试密钥迁移。');
    }
  }
  return { baseURL, model, apiKey: typeof apiKey === 'string' ? apiKey : '' };
}

function localModel(baseURL) {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname); }
  catch { return false; }
}

export function configured(config) {
  return !!(config.baseURL && config.model && (config.apiKey || localModel(config.baseURL)));
}

export function publicConfig(config) {
  return { baseURL: config.baseURL || '', model: config.model || '', configured: configured(config), hasKey: !!config.apiKey };
}

export function saveConfiguration(repository, input) {
  const stored = readStored(repository);
  const next = { baseURL: stored.value.baseURL ?? '', model: stored.value.model ?? '' };
  for (const field of ['baseURL', 'model']) {
    if (!(field in input)) continue;
    if (typeof input[field] !== 'string' || input[field].length > 2000) {
      throw new ServiceError('AI 地址或模型名称无效。');
    }
    next[field] = input[field].trim();
  }
  if (next.baseURL) {
    let url;
    try { url = new URL(next.baseURL); }
    catch { throw new ServiceError('模型地址必须是完整的 HTTP 或 HTTPS 地址。'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new ServiceError('模型地址格式无效。');
    }
    next.baseURL = next.baseURL.replace(/\/+$/, '');
  }
  if (!input.clearKey && 'apiKey' in input && (typeof input.apiKey !== 'string' || input.apiKey.length > 8000)) {
    throw new ServiceError('密钥格式无效。');
  }
  let apiKey = input.clearKey ? '' : input.apiKey?.trim() || '';
  let newRef;
  if (apiKey) {
    newRef = prepareCredential(repository, apiKey);
    next.credentialRef = newRef;
  } else if (!input.clearKey && stored.value.credentialRef) {
    next.credentialRef = stored.value.credentialRef;
    apiKey = readCredential(repository, next.credentialRef);
  } else if (!input.clearKey && stored.value.apiKey) {
    apiKey = stored.value.apiKey;
    newRef = prepareCredential(repository, apiKey);
    next.credentialRef = newRef;
  }
  commitConfiguration(repository, stored, next, newRef);
  return { ...next, apiKey };
}
