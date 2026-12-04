import { randomBytes, createHash, createPublicKey, verify } from 'node:crypto';

export const ISSUER = 'https://auth.openai.com';
export const API = 'https://api.openai.com/v1';
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const random = () => randomBytes(32).toString('base64url');
export class AppError extends Error {
  constructor(message, status = 502, code = 'provider_error') { super(message); this.status = status; this.code = code; }
}

export function createTransaction(redirectUri, registration = null, now = Date.now()) {
  const verifier = random();
  return { state: random(), nonce: random(), verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    redirectUri, registration, expiresAt: now + 10 * 60_000 };
}

export function authorizeUrl(tx, hostId) {
  const url = new URL(`${ISSUER}/api/accounts/authorize`);
  const params = { client_id: tx.registration?.clientId ?? 'dynamic_agent_client',
    ext_agent_host_id: hostId, response_type: 'code', redirect_uri: tx.redirectUri,
    scope: `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`,
    resource: API, state: tx.state, nonce: tx.nonce,
    code_challenge: tx.challenge, code_challenge_method: 'S256' };
  if (!tx.registration) params.agent_name_hint = 'EA Local';
  if (tx.registration?.email) params.login_hint = tx.registration.email;
  url.search = new URLSearchParams(params).toString();
  return url.href;
}

export function verifyIdentity(token, keys, { clientId, nonce, now = Date.now() }) {
  try {
    const parts = typeof token === 'string' ? token.split('.') : [];
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) throw Error();
    const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit !== undefined) throw Error();
    const matches = keys.filter(k => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256'));
    if (matches.length !== 1) throw Error();
    const key = createPublicKey({ key: matches[0], format: 'jwk' });
    if (key.asymmetricKeyDetails.modulusLength < 2048) throw Error();
    if (!verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) throw Error();
    const seconds = now / 1000;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (payload.iss !== ISSUER || !aud.includes(clientId) || (aud.length > 1 && payload.azp !== clientId)) throw Error();
    if (!Number.isFinite(payload.exp) || payload.exp < seconds - 5 || !Number.isFinite(payload.iat) || payload.iat > seconds + 5) throw Error();
    if (payload.nbf !== undefined && (!Number.isFinite(payload.nbf) || payload.nbf > seconds + 5)) throw Error();
    if (payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub) throw Error();
    return payload;
  } catch { throw new AppError('The OpenAI identity token could not be verified. Start sign-in again.', 401, 'identity_invalid'); }
}

function providerError(status, code) {
  const safeCode = typeof code === 'string' && /^[a-z0-9_]{1,90}$/i.test(code) ? code : 'provider_error';
  if (/usage_limit|usage_unavailable|rate_limit|credit_balance/.test(safeCode) || status === 429)
    return new AppError('The ChatGPT plan or app usage limit was reached. Review Manage usage in ChatGPT. No API-key fallback was used.', 429, safeCode);
  if (status === 401 || /invalid_grant|token_expired/.test(safeCode)) return new AppError('The ChatGPT session expired or was revoked. Sign in again.', 401, safeCode);
  if (status === 403 || /scope|permission|subscription/.test(safeCode)) return new AppError('This account has not granted the required ChatGPT plan access, or the selected model is unavailable. Review consent and account eligibility.', 403, safeCode);
  return new AppError(`OpenAI could not complete the request (${safeCode}). Try again or reconnect your account.`, status >= 400 && status < 500 ? status : 502, safeCode);
}

export async function* readSSE(body) {
  const decoder = new TextDecoder();
  let buffer = '', data = [], bytes = 0;
  function consume(line) {
    if (line === '') {
      const payload = data.join('\n'); data = [];
      if (!payload || payload === '[DONE]') return null;
      return JSON.parse(payload);
    }
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    return null;
  }
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > 8 * 1024 * 1024) throw new AppError('The AI response exceeded the prototype response limit. Start a shorter chat.');
    buffer += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).replace(/\r$/, ''); buffer = buffer.slice(end + 1);
      const event = consume(line); if (event) yield event;
    }
  }
  buffer += decoder.decode();
  if (buffer) { const event = consume(buffer.replace(/\r$/, '')); if (event) yield event; }
  const last = consume(''); if (last) yield last;
}

async function readResponseText(body) {
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > 8 * 1024 * 1024) throw new AppError('The AI response exceeded the prototype response limit. Start a shorter chat.');
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function requireCompletedResponse(response) {
  if (response?.error) throw providerError(502, response.error.code);
  if (response?.status === 'incomplete') throw new AppError('The model response was incomplete. Partial text is not a completed answer.', 502, 'response_incomplete');
  if (response?.status === 'failed') throw providerError(502, response.error?.code);
  if (response?.status !== 'completed' || !Array.isArray(response.output))
    throw new AppError('OpenAI returned a response without confirmed completion. No completed answer or project action was accepted.', 502, 'response_not_completed');
  return response;
}

function emitCompletedText(response, emit) {
  for (const item of response.output) {
    if (item.type !== 'message') continue;
    for (const content of item.content ?? []) {
      const text = content.type === 'output_text' ? content.text : content.type === 'refusal' ? content.refusal : null;
      if (typeof text === 'string' && text) emit({ type: 'delta', text });
    }
  }
}

export class OpenAIProvider {
  constructor(fetcher = fetch) { this.fetcher = fetcher; this.keyCache = null; this.discovery = null; }
  async request(url, init = {}) {
    try { return await this.fetcher(url, { ...init, signal: init.signal ?? AbortSignal.timeout(20_000) }); }
    catch (error) {
      if (init.signal?.aborted) throw error;
      throw new AppError('Could not reach OpenAI. Check the internet connection, then try again.', 502, 'network_error');
    }
  }
  async json(url, init = {}) {
    const response = await this.request(url, init);
    let body;
    try { body = await response.json(); } catch { throw new AppError('OpenAI returned an unreadable response. Try again.'); }
    if (!response.ok) throw providerError(response.status, body.error?.code ?? body.error);
    return body;
  }
  async metadata() {
    if (!this.discovery) {
      const doc = await this.json(`${ISSUER}/.well-known/openid-configuration`);
      if (doc.issuer !== ISSUER || doc.jwks_uri !== `${ISSUER}/.well-known/jwks.json` || doc.token_endpoint !== `${ISSUER}/api/accounts/oauth/token` || doc.revocation_endpoint !== `${ISSUER}/api/accounts/oauth/revoke`) throw new AppError('OpenAI discovery endpoints did not match the expected issuer. Sign-in stopped.');
      this.discovery = doc;
    }
    return this.discovery;
  }
  async keys(kid) {
    if (!this.keyCache || this.keyCache.expiresAt < Date.now() || !this.keyCache.keys.some(k => k.kid === kid)) {
      const metadata = await this.metadata();
      const jwks = await this.json(metadata.jwks_uri);
      if (!Array.isArray(jwks.keys)) throw new AppError('OpenAI signing keys are unavailable.');
      this.keyCache = { keys: jwks.keys, expiresAt: Date.now() + 5 * 60_000 };
    }
    return this.keyCache.keys;
  }
  async finishSignIn(tx, params) {
    if (tx.expiresAt < Date.now() || params.get('state') !== tx.state) throw new AppError('Sign-in expired or could not be matched to this browser. Start again.', 400, 'state_invalid');
    if (params.has('error')) throw new AppError('ChatGPT sign-in or plan permission was declined. Use Continue with ChatGPT to try again.', 400, 'consent_declined');
    const clientId = params.get('client_id') ?? tx.registration?.clientId;
    if (!clientId || clientId === 'dynamic_agent_client' || (tx.registration && clientId !== tx.registration.clientId)) throw new AppError('The sign-in response did not contain the expected registered client.', 400, 'client_invalid');
    const code = params.get('code');
    if (!code) throw new AppError('No authorization code was returned. Start sign-in again.', 400);
    const metadata = await this.metadata();
    const tokens = await this.json(metadata.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: tx.verifier, redirect_uri: tx.redirectUri, resource: API }) });
    let kid;
    try { kid = JSON.parse(Buffer.from(tokens.id_token.split('.')[0], 'base64url')).kid; } catch { throw new AppError('OpenAI did not return a valid identity token.', 401); }
    const identity = verifyIdentity(tokens.id_token, await this.keys(kid), { clientId, nonce: tx.nonce });
    if (tx.registration && tx.registration.subject !== identity.sub) throw new AppError('The returned account does not match the selected account. Start a new account connection.', 401);
    const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/) : [];
    if (!scopes.includes(PLAN_SCOPE) || !scopes.includes('resource.invoke')) throw new AppError('Sign-in succeeded, but permission to use your ChatGPT plan was not granted. Reconnect and enable that permission.', 403, 'plan_scope_missing');
    if (typeof tokens.access_token !== 'string' || !tokens.access_token || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw new AppError('OpenAI did not return usable plan credentials.', 401);
    return { clientId, subject: identity.sub, email: typeof identity.email === 'string' ? identity.email : '', name: typeof identity.name === 'string' ? identity.name : 'ChatGPT account', tokens, expiresAt: Date.now() + tokens.expires_in * 1000 };
  }
  async access(account) {
    if (account.expiresAt > Date.now() + 60_000) return account.tokens.access_token;
    if (!account.tokens.refresh_token) throw new AppError('This ChatGPT sign-in has expired. Sign in again.', 401);
    if (!account.refreshing) account.refreshing = (async () => {
      const metadata = await this.metadata();
      const tokens = await this.json(metadata.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: account.clientId, refresh_token: account.tokens.refresh_token, resource: API }) });
      if (!tokens.access_token || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw new AppError('The ChatGPT session could not be renewed. Sign in again.', 401);
      if (tokens.scope && !tokens.scope.split(/\s+/).includes(PLAN_SCOPE)) throw new AppError('ChatGPT plan permission was removed. Reconnect your account.', 403);
      account.tokens = { ...account.tokens, ...tokens };
      account.expiresAt = Date.now() + tokens.expires_in * 1000;
      return tokens.access_token;
    })().finally(() => { account.refreshing = null; });
    return account.refreshing;
  }
  async models(account) {
    const body = await this.json(`${API}/models`, { headers: { authorization: `Bearer ${await this.access(account)}` } });
    if (!Array.isArray(body.models)) throw new AppError('OpenAI returned an unsupported model catalog. No model was assumed.');
    const models = body.models.filter(m => m.visibility === 'list' && typeof m.slug === 'string').map(m => ({ id: m.slug, name: m.display_name || m.slug }));
    if (!models.length) throw new AppError('No available models were returned for this ChatGPT account.', 403, 'no_models');
    return models;
  }
  async response(account, input, model, tools, instructions, emit, signal) {
    const response = await this.request(`${API}/responses`, { method: 'POST', headers: { authorization: `Bearer ${await this.access(account)}`, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ model, input, instructions, tools, store: false, stream: true, include: ['reasoning.encrypted_content'] }), signal });
    if (!response.ok) {
      let error; try { error = await response.json(); } catch { /* Report only sanitized codes. */ }
      throw providerError(response.status, error?.error?.code);
    }
    let eventBody = response.body;
    if (!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      // Some response paths buffer the completed response or omit the SSE MIME type.
      // Validate the actual terminal response, instead of treating its MIME type as proof of failure.
      const text = await readResponseText(response.body);
      if (/^\s*(?:data:|event:|:)/.test(text)) {
        eventBody = (async function* () { yield new TextEncoder().encode(text); })();
      } else {
        let body;
        try { body = JSON.parse(text); }
        catch { throw new AppError('OpenAI returned an unsupported response format. No completed answer was accepted.', 502, 'response_format_invalid'); }
        if (body?.type === 'response.failed' || body?.type === 'error') throw providerError(502, body.response?.error?.code ?? body.error?.code ?? body.code);
        const completed = requireCompletedResponse(body?.type === 'response.completed' ? body.response : body);
        emitCompletedText(completed, emit);
        return completed;
      }
    }
    for await (const event of readSSE(eventBody)) {
      if (['response.output_text.delta', 'response.refusal.delta'].includes(event.type) && typeof event.delta === 'string') emit({ type: 'delta', text: event.delta });
      if (event.type === 'response.failed' || event.type === 'error') throw providerError(502, event.response?.error?.code ?? event.code);
      if (event.type === 'response.incomplete') throw new AppError('The model response was incomplete. Partial text is not a completed answer.', 502, 'response_incomplete');
      if (event.type === 'response.completed') {
        return requireCompletedResponse(event.response);
      }
    }
    throw new AppError('The connection ended before OpenAI confirmed completion. Partial text is not a completed answer.', 502, 'stream_interrupted');
  }
  async signOut(account) {
    if (!account?.tokens.refresh_token) return true;
    try {
      const metadata = await this.metadata();
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await this.request(metadata.revocation_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: account.tokens.refresh_token, token_type_hint: 'refresh_token', client_id: account.clientId }), signal: AbortSignal.timeout(8_000) });
          if (response.status === 200) return true;
          if (response.status < 500) return false;
        } catch { /* A second attempt may succeed; never report unconfirmed revocation. */ }
      }
    } catch { /* Local sign-out still clears credentials. */ }
    return false;
  }
}

export function outputToInput(items) {
  return items.map(item => {
    if (item.type === 'function_call') {
      const result = { type: item.type, call_id: item.call_id, name: item.name, arguments: item.arguments };
      if (item.namespace) result.namespace = item.namespace;
      return result;
    }
    if (item.type === 'message') return { type: 'message', role: 'assistant', content: item.content };
    if (item.type === 'reasoning') return { type: 'reasoning', summary: item.summary ?? [], ...(item.encrypted_content ? { encrypted_content: item.encrypted_content } : {}) };
    throw new AppError('The model returned an unsupported output type. No project action was performed.');
  });
}
