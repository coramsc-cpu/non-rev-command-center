/**
 * GitHub Gist Two-Way Sync Module
 * Pure browser fetch() against GitHub REST API v3 — zero backend dependencies.
 */

import { validateImportedPayload } from './storage.js';
import { normalizeZedPortalUrls } from '../data/zedCarriers.js';

const GITHUB_API = 'https://api.github.com';

function buildHeaders(pat) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (pat && pat.trim()) {
    headers.Authorization = `Bearer ${pat.trim()}`;
  }
  return headers;
}

async function handleResponse(res) {
  if (res.ok) {
    return res.json();
  }
  let detail = '';
  try {
    const body = await res.json();
    detail = body.message || '';
  } catch {
    detail = res.statusText;
  }

  if (res.status === 401) {
    throw new Error(`GitHub auth failed (401): Check your PAT and "gist" scope. ${detail}`);
  }
  if (res.status === 404) {
    throw new Error(`Gist not found (404): Verify Gist ID or create a new private Gist. ${detail}`);
  }
  if (res.status === 403) {
    throw new Error(`GitHub access/rate-limit error (403): ${detail}`);
  }
  throw new Error(`GitHub API error (${res.status}): ${detail}`);
}

export function isSyncConfigured(config) {
  return Boolean(config?.pat?.trim() && config?.gistId?.trim());
}

/**
 * Create a new private (secret) Gist initialized with current app state.
 */
export async function createPrivateGist(config, statePayload) {
  const pat = (config?.pat || '').trim();
  const filename = (config?.filename || 'nonrev-command-center.json').trim() || 'nonrev-command-center.json';

  if (!pat) {
    throw new Error('Enter a GitHub Personal Access Token (with gist scope) first.');
  }

  const res = await fetch(`${GITHUB_API}/gists`, {
    method: 'POST',
    headers: buildHeaders(pat),
    body: JSON.stringify({
      description: 'Non-Rev Flight Command Center — Cross-Device Sync Store',
      public: false,
      files: {
        [filename]: {
          content: JSON.stringify({
            ...statePayload,
            zedPortalUrls: normalizeZedPortalUrls(statePayload?.zedPortalUrls)
          })
        }
      }
    })
  });

  const data = await handleResponse(res);
  return {
    gistId: data.id,
    htmlUrl: data.html_url,
    syncedAt: new Date().toISOString()
  };
}

/**
 * Push local state payload to the configured GitHub Gist.
 */
export async function pushToGist(config, statePayload) {
  const pat = (config?.pat || '').trim();
  const gistId = (config?.gistId || '').trim();
  const filename = (config?.filename || 'nonrev-command-center.json').trim() || 'nonrev-command-center.json';

  if (!pat || !gistId) {
    throw new Error('Configure both GitHub PAT and Gist ID before pushing.');
  }

  const res = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: buildHeaders(pat),
    body: JSON.stringify({
      description: 'Non-Rev Flight Command Center — Cross-Device Sync Store',
      files: {
        [filename]: {
          content: JSON.stringify({
            ...statePayload,
            zedPortalUrls: normalizeZedPortalUrls(statePayload?.zedPortalUrls)
          })
        }
      }
    })
  });

  const data = await handleResponse(res);
  return {
    gistId: data.id,
    updatedAt: data.updated_at,
    syncedAt: new Date().toISOString()
  };
}

/**
 * Pull remote state payload from the configured GitHub Gist.
 */
export async function pullFromGist(config) {
  const pat = (config?.pat || '').trim();
  const gistId = (config?.gistId || '').trim();
  const filename = (config?.filename || 'nonrev-command-center.json').trim() || 'nonrev-command-center.json';

  if (!gistId) {
    throw new Error('Configure a Gist ID before pulling.');
  }

  const res = await fetch(`${GITHUB_API}/gists/${encodeURIComponent(gistId)}`, {
    method: 'GET',
    headers: buildHeaders(pat),
    cache: 'no-store'
  });

  const data = await handleResponse(res);
  const files = data.files || {};
  const fileObj = files[filename] || Object.values(files).find((f) => f.filename.endsWith('.json'));

  if (!fileObj) {
    throw new Error(`File "${filename}" not found in Gist ${gistId}.`);
  }

  let rawContent = fileObj.content;
  if (fileObj.truncated && fileObj.raw_url) {
    const rawRes = await fetch(fileObj.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) throw new Error('Failed to fetch full truncated Gist file.');
    rawContent = await rawRes.text();
  }

  let parsed;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    throw new Error('Remote Gist content is not valid JSON.');
  }

  const validated = validateImportedPayload(parsed);
  return {
    payload: validated,
    remoteUpdatedAt: data.updated_at || validated.updatedAt,
    syncedAt: new Date().toISOString()
  };
}

export function formatSyncTimestamp(isoString) {
  if (!isoString) return 'Not synced';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Not synced';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const localTime = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${hh}:${mm}Z (${localTime})`;
}
