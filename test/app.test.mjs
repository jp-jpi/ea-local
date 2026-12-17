import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rename, readdir, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApplication } from '../server.mjs';
import { AppError, ISSUER, API, OpenAIProvider, createTransaction, authorizeUrl, verifyIdentity, readSSE } from '../lib/openai.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig', alg: 'RS256' };
const jwt = (claims = {}, header = {}) => {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key', ...header })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: ISSUER, aud: 'oaiapp_test', sub: 'test-user', nonce: 'nonce', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, ...claims })).toString('base64url');
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
};
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const stream = events => {
  const text = events.map(event => `data: ${JSON.stringify(event)}\r\n\r\n`).join('');
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7)); controller.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
};
const completed = output => ({ type: 'response.completed', response: { id: 'response-test', status: 'completed', output } });
const answer = text => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }], status: 'completed' });

function mockProvider(options = {}) {
  const config = { nonce: 'nonce', scope: 'openid resource.invoke chatgpt.tokens.use.direct', responseCalls: [], tokenCalls: [], ...options };
  const provider = new OpenAIProvider(async (url, init = {}) => {
    if (url.endsWith('openid-configuration')) return json({ issuer: ISSUER, jwks_uri: `${ISSUER}/.well-known/jwks.json`, token_endpoint: `${ISSUER}/api/accounts/oauth/token`, revocation_endpoint: `${ISSUER}/api/accounts/oauth/revoke` });
    if (url.endsWith('jwks.json')) return json({ keys: [jwk] });
    if (url.endsWith('/oauth/token')) {
      const body = Object.fromEntries(new URLSearchParams(init.body)); config.tokenCalls.push(body);
      if (body.grant_type === 'refresh_token') return json({ access_token: 'refreshed-test-access', refresh_token: 'rotated-test-refresh', expires_in: 3600 });
      return json({ access_token: 'test-access-secret', refresh_token: 'test-refresh-secret', id_token: jwt({ nonce: config.nonce, email: 'sample@example.test', name: 'Sample User' }), expires_in: 3600, scope: config.scope });
    }
    if (url.endsWith('/oauth/revoke')) return new Response('', { status: config.revocationStatus || 200 });
    if (url === `${API}/models`) return json({ models: [{ slug: 'model-test', display_name: 'Test model', visibility: 'list' }, { slug: 'hidden-test', visibility: 'hidden' }] });
    if (url === `${API}/responses`) {
      const body = JSON.parse(init.body); config.responseCalls.push(body);
      if (options.bufferedResponses) return json(options.bufferedResponses[Math.min(config.responseCalls.length - 1, options.bufferedResponses.length - 1)]);
      if (options.mislabeledStream) {
        const response = stream(options.mislabeledStream);
        return new Response(response.body, { headers: { 'content-type': 'application/octet-stream' } });
      }
      if (options.responseEvents) return stream(options.responseEvents);
      if (config.responseCalls.length === 1) return stream([completed([{ type: 'reasoning', summary: [], encrypted_content: 'test-encrypted' }, { type: 'function_call', namespace: 'project', name: 'validate_project', call_id: 'call-1', arguments: options.toolArguments || '{}' }])]);
      return stream([{ type: 'response.output_text.delta', delta: 'The sample passed. ✓' }, completed([answer('The sample passed. ✓')])]);
    }
    throw Error('Unexpected mock provider endpoint');
  });
  return { provider, config };
}

async function harness(t, options = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'ea-local-test-'));
  const { provider, config } = mockProvider(options);
  const app = await createApplication({ provider, dataDir, desktopAuth: options.desktopAuth ?? null, projectAccess: options.projectAccess ?? null });
  const origin = await app.listen(0);
  t.after(async () => {
    app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve));
    if (path.dirname(path.resolve(dataDir)) !== path.resolve(tmpdir()) || !path.basename(dataDir).startsWith('ea-local-test-')) throw Error('Refusing cleanup outside the test temporary directory.');
    await rm(dataDir, { recursive: true, force: true });
  });
  let cookie = '', csrf;
  async function request(url, data, extra = {}) {
    const response = await fetch(`${origin}${url}`, { method: data === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, ...(data === undefined ? {} : { origin, 'content-type': 'application/json', 'x-ea-csrf': csrf }), ...extra }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return response;
  }
  async function session() { const body = await (await request('/api/session')).json(); csrf = body.csrf; return body; }
  await session();
  async function login(registrationId = null) {
    const response = await request('/api/auth/start', { registrationId });
    const auth = new URL((await response.json()).url); config.nonce = auth.searchParams.get('nonce');
    const callback = `/auth/callback?${new URLSearchParams({ state: auth.searchParams.get('state'), code: 'synthetic-code', client_id: 'oaiapp_test' })}`;
    const returned = await request(callback); const state = await session();
    return { auth, callback, returned, state };
  }
  function adoptSession(id, name = 'ea_local_session') { cookie = `${name}=${id}`; }
  return { ...app, origin, dataDir, provider, config, request, session, login, adoptSession };
}

test('PKCE authorization binds nonce, host, loopback redirect, and plan scopes', () => {
  const tx = createTransaction('http://127.0.0.1:1455/auth/callback');
  const url = new URL(authorizeUrl(tx, 'urn:uuid:test'));
  assert.equal(url.origin, ISSUER); assert.equal(url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256'); assert.equal(url.searchParams.get('nonce'), tx.nonce);
  assert.ok(url.searchParams.get('scope').includes('chatgpt.tokens.use.direct'));
  assert.ok(!url.href.includes(tx.verifier));
});
test('ID-token signature, issuer, audience, nonce, expiry, and algorithm are checked', () => {
  const expected = { clientId: 'oaiapp_test', nonce: 'nonce' };
  assert.equal(verifyIdentity(jwt(), [jwk], expected).sub, 'test-user');
  for (const claims of [{ iss: 'https://attacker.example' }, { aud: 'other' }, { nonce: 'other' }, { exp: 1 }, { iat: Date.now() / 1000 + 600 }, { sub: '' }, { aud: ['oaiapp_test', 'other'] }]) assert.throws(() => verifyIdentity(jwt(claims), [jwk], expected), /could not be verified/);
  assert.throws(() => verifyIdentity(jwt({}, { alg: 'none' }), [jwk], expected));
  const signed = jwt().split('.'); signed[1] = Buffer.from(JSON.stringify({ sub: 'attacker' })).toString('base64url');
  assert.throws(() => verifyIdentity(signed.join('.'), [jwk], expected));
});
test('SSE handles fragmented UTF-8 and CRLF', async () => {
  const events = []; for await (const event of readSSE(stream([{ type: 'delta', text: '✓ café' }]).body)) events.push(event);
  assert.deepEqual(events, [{ type: 'delta', text: '✓ café' }]);
});
test('loopback app serves real UI and synthetic preview without sign-in', async t => {
  const h = await harness(t); const response = await h.request('/');
  assert.equal(response.status, 200); assert.match(await response.text(), /Continue with ChatGPT/);
  assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  const navigation = await h.request('/finding-navigation.mjs'); assert.equal(navigation.status, 200); assert.match(await navigation.text(), /export function findingTarget/);
  const preview = await (await h.request('/api/project?sample=dependency-error')).json();
  assert.equal(preview.result.errors, 2); assert.equal(preview.source, 'local_preview');
  assert.equal((await h.request('/api/models')).status, 401);
  assert.equal((await h.request('/api/chat', { message: 'hello' })).status, 401);
});
test('cross-origin CSRF, DNS-rebinding Host, and arbitrary sample targets are rejected', async t => {
  const h = await harness(t);
  assert.equal((await h.request('/api/auth/start', {}, { origin: 'https://attacker.example' })).status, 403);
  assert.equal((await h.request('/api/auth/start', {}, { 'x-ea-csrf': 'wrong' })).status, 403);
  assert.equal((await h.request('/api/project?sample=../../private')).status, 400);
  const response = await new Promise((resolve, reject) => {
    import('node:http').then(({ request }) => { const req = request(h.origin, { headers: { host: 'attacker.example' } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); req.on('error', reject); req.end(); });
  });
  assert.equal(response, 403);
});
test('OAuth completes with verified identity, remembers client metadata, and rejects callback replay', async t => {
  const h = await harness(t); const login = await h.login();
  assert.equal(login.returned.status, 303); assert.equal(login.state.connected, true);
  assert.equal(login.state.account.email, 'sample@example.test');
  const metadata = await readFile(path.join(h.dataDir, 'registration.json'), 'utf8');
  assert.match(metadata, /oaiapp_test/); assert.doesNotMatch(metadata, /test-access-secret|test-refresh-secret|id_token/);
  await h.request(login.callback); const replay = await h.session();
  assert.equal(replay.flash.kind, 'error'); assert.match(replay.flash.message, /No active sign-in/);
  const models = await (await h.request('/api/models')).json();
  assert.deepEqual(models.models, [{ id: 'model-test', name: 'Test model' }]);
});
test('state mismatch never redeems a code', async t => {
  const h = await harness(t); await h.request('/api/auth/start', {});
  await h.request('/auth/callback?state=wrong&code=synthetic-code&client_id=oaiapp_test');
  const result = await h.session(); assert.equal(result.connected, false); assert.equal(h.config.tokenCalls.length, 0);
});
test('identity-only consent does not authorize model usage', async t => {
  const h = await harness(t, { scope: 'openid email' });
  const { state } = await h.login(); assert.equal(state.connected, false); assert.match(state.flash.message, /permission.*not granted/);
});
test('full mocked chat performs namespaced tool call, returns Gantt, and feeds result back to model', async t => {
  const h = await harness(t); await h.login(); await h.request('/api/models');
  const response = await h.request('/api/chat', { message: 'Validate and show the Gantt.', model: 'model-test', sampleId: 'baseline' });
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  const tool = events.find(e => e.type === 'tool_result');
  assert.equal(tool.result.status, 'PASS'); assert.equal(tool.result.chart.tasks.length, 6);
  assert.equal(events.at(-1).type, 'done'); assert.equal(h.config.responseCalls.length, 2);
  const first = h.config.responseCalls[0], second = h.config.responseCalls[1];
  assert.equal(first.store, false); assert.equal(first.stream, true); assert.equal(first.tools[0].type, 'namespace');
  assert.equal(first.previous_response_id, undefined); assert.equal(first.max_output_tokens, undefined);
  assert.ok(second.input.some(i => i.type === 'function_call_output' && i.call_id === 'call-1' && JSON.parse(i.output).status === 'PASS'));
  assert.ok(second.input.some(i => i.type === 'reasoning' && i.encrypted_content === 'test-encrypted'));
  const session = await h.session(); assert.equal(session.messages.length, 2); assert.match(session.messages[1].text, /sample passed/);
  assert.equal((await h.request('/api/chat', { message: 'hello', model: 'invented', sampleId: 'baseline' })).status, 400);
});
test('unexpected model tool arguments are rejected before local execution', async t => {
  const h = await harness(t, { toolArguments: '{"path":"private"}' }); await h.login();
  const response = await h.request('/api/chat', { message: 'Inspect', model: 'model-test', sampleId: 'baseline' });
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  assert.ok(!events.some(e => e.type === 'tool_result'));
  assert.equal(events.at(-1).code, 'tool_arguments_invalid');
});
test('a late usage error is not reported as completed or saved as chat history', async t => {
  const h = await harness(t, { responseEvents: [{ type: 'response.output_text.delta', delta: 'Tentative text' }, { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }] });
  await h.login();
  const response = await h.request('/api/chat', { message: 'Check', model: 'model-test', sampleId: 'baseline' });
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  assert.ok(events.some(e => e.type === 'delta')); assert.equal(events.at(-1).type, 'error');
  assert.ok(!events.some(e => e.type === 'done')); assert.equal((await h.session()).messages.length, 0);
});
test('truncated provider stream fails even after receiving text', async () => {
  const { provider } = mockProvider({ responseEvents: [{ type: 'response.output_text.delta', delta: 'Partial' }] });
  const account = { tokens: { access_token: 'test' }, expiresAt: Date.now() + 3600000 };
  await assert.rejects(provider.response(account, [], 'model-test', [], '', () => {}, AbortSignal.timeout(5000)), /before OpenAI confirmed completion/);
});
test('refresh is serialized and rotates the saved token', async () => {
  const { provider, config } = mockProvider();
  const account = { clientId: 'oaiapp_test', tokens: { access_token: 'old', refresh_token: 'old-refresh' }, expiresAt: 0 };
  const tokens = await Promise.all([provider.access(account), provider.access(account)]);
  assert.deepEqual(tokens, ['refreshed-test-access', 'refreshed-test-access']);
  assert.equal(config.tokenCalls.length, 1); assert.equal(account.tokens.refresh_token, 'rotated-test-refresh');
  assert.equal(config.tokenCalls[0].client_id, 'oaiapp_test');
});
test('sign-out clears local state and subsequent login reuses the issued registration', async t => {
  const h = await harness(t); await h.login();
  const logout = await (await h.request('/api/auth/logout', {})).json(); assert.equal(logout.revoked, true);
  assert.equal((await h.session()).connected, false);
  const login = await h.login('oaiapp_test'); assert.equal(login.auth.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(login.auth.searchParams.has('agent_name_hint'), false); assert.equal(login.state.connected, true);
});
test('unconfirmed remote revocation is reported honestly', async t => {
  const h = await harness(t, { revocationStatus: 503 }); await h.login();
  const result = await (await h.request('/api/auth/logout', {})).json();
  assert.equal(result.revoked, false); assert.match(result.message, /could not be confirmed/);
  assert.equal((await h.session()).connected, false);
});

test('OAuth return can load the landing page while cross-site API requests remain blocked', async t => {
  const h = await harness(t); await h.login();
  const landing = await h.request('/', undefined, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' });
  assert.equal(landing.status, 200); assert.match(await landing.text(), /Continue with ChatGPT/);
  assert.equal((await h.request('/api/session', undefined, { 'sec-fetch-site': 'cross-site' })).status, 403);
});

test('desktop sign-in returns through a separate browser and updates the initiating native session', async t => {
  let authorizationUrl, nativeResult;
  const h = await harness(t, { desktopAuth: {
    async openAuthorization(url) { authorizationUrl = url; },
    async onComplete(result) { nativeResult = result; }
  } });
  const started = await (await h.request('/api/auth/start', {})).json();
  assert.deepEqual(started, { openedExternally: true });
  const auth = new URL(authorizationUrl); h.config.nonce = auth.searchParams.get('nonce');
  // System browser has no cookie belonging to the embedded desktop window.
  const callback = await fetch(`${h.origin}/auth/callback?${new URLSearchParams({ state: auth.searchParams.get('state'), code: 'synthetic-code', client_id: 'oaiapp_test' })}`, { redirect: 'manual', headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(callback.status, 200); assert.match(await callback.text(), /Return to EA Local/);
  assert.equal(callback.headers.get('set-cookie'), null);
  assert.equal(nativeResult.origin, h.origin);
  h.adoptSession(nativeResult.sessionId, nativeResult.cookieName);
  const connected = await h.session(); assert.equal(connected.connected, true); assert.equal(connected.flash.kind, 'success');
  const models = await (await h.request('/api/models')).json(); assert.equal(models.models[0].id, 'model-test');
  nativeResult = null;
  await fetch(`${h.origin}/auth/callback?${new URLSearchParams({ state: auth.searchParams.get('state'), code: 'synthetic-code', client_id: 'oaiapp_test' })}`, { redirect: 'manual' });
  assert.equal(nativeResult, null, 'The desktop callback state must be one-use.');
});

test('buffered JSON responses complete a real tool-result loop without an SSE content type', async t => {
  const h = await harness(t, { bufferedResponses: [
    { id: 'response-json-1', status: 'completed', output: [{ type: 'function_call', namespace: 'project', name: 'validate_project', call_id: 'json-call', arguments: '{}' }] },
    { id: 'response-json-2', status: 'completed', output: [answer('The buffered response completed.')] }
  ] });
  await h.login();
  const response = await h.request('/api/chat', { message: 'Validate the sample.', model: 'model-test', sampleId: 'baseline' });
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  assert.equal(events.find(e => e.type === 'tool_result').result.status, 'PASS');
  assert.equal(events.find(e => e.type === 'delta').text, 'The buffered response completed.');
  assert.equal(events.at(-1).type, 'done'); assert.equal((await h.session()).messages.length, 2);
  assert.ok(h.config.responseCalls[1].input.some(i => i.type === 'function_call_output' && i.call_id === 'json-call'));
  assert.equal(h.config.responseCalls[0].stream, true, 'Plan requests must still request streaming.');
});

test('buffered JSON errors and incomplete responses cannot become completed answers', async () => {
  for (const body of [
    { status: 'incomplete', output: [answer('Partial text')] },
    { status: 'in_progress', output: [answer('Pending text')] },
    { output: [answer('No completion status')] },
    { error: { code: 'subscription_sharing_usage_limit_exceeded' } }
  ]) {
    const { provider } = mockProvider({ bufferedResponses: [body] });
    const emitted = [];
    await assert.rejects(provider.response({ tokens: { access_token: 'test' }, expiresAt: Date.now() + 3600000 }, [], 'model-test', [], '', event => emitted.push(event), AbortSignal.timeout(5000)));
    assert.deepEqual(emitted, []);
  }
});

test('completed SSE envelopes in JSON and mislabeled SSE streams remain usable', async () => {
  for (const options of [
    { bufferedResponses: [completed([answer('Completed JSON envelope')])] },
    { mislabeledStream: [{ type: 'response.output_text.delta', delta: 'Completed SSE' }, completed([answer('Completed SSE')])] }
  ]) {
    const { provider } = mockProvider(options); const events = [];
    const result = await provider.response({ tokens: { access_token: 'test' }, expiresAt: Date.now() + 3600000 }, [], 'model-test', [], '', event => events.push(event), AbortSignal.timeout(5000));
    assert.equal(result.status, 'completed'); assert.ok(events.some(e => e.type === 'delta'));
  }
});

test('desktop file workflow works signed out and opens only the managed project locations', async t => {
  let shown, opened;
  const h = await harness(t, { projectAccess: {
    chooseParent: async () => h.dataDir,
    chooseProjectFile: async () => h.workspace.snapshot().files.register,
    confirmDiscard: async () => false,
    showFolder: async file => { shown = file; }, openFile: async file => { opened = file; }
  } });
  assert.equal((await h.session()).connected, false);
  assert.equal((await h.request('/api/workspace/create', { name: 'Offline Test', description: '', template: 'empty' }, { 'x-ea-csrf': 'wrong' })).status, 403);
  const created = await (await h.request('/api/workspace/create', { name: 'Offline Test', description: '', template: 'empty', path: 'ignored-arbitrary-path' })).json();
  assert.equal(created.workspace.folder, path.join(await realpath(h.dataDir), 'Offline Test'));
  const goal = await (await h.request('/api/workspace/save-task', { mode: 'create', expectedRevision: created.workspace.revision, task: { title: 'Offline milestone', owner: 'Sample owner', parentId: null, type: 'milestone', reportingDate: '2027-01-05', start: '', finish: '', progress: 0, dependsOn: [] } })).json();
  const parentId = goal.workspace.project.tasks[0].id;
  const invalid = await h.request('/api/workspace/save-task', { mode: 'create', task: { title: 'Bad task', owner: '', type: 'task', parentId, start: '2027-01-05', finish: '2027-01-04', progress: 0, dependsOn: [] } });
  assert.equal(invalid.status, 422); assert.match((await invalid.json()).fields.finish, /Finish/);
  const late = await h.request('/api/workspace/save-task', { mode: 'create', task: { title: 'Late task', owner: '', type: 'task', parentId, start: '2027-01-05', finish: '2027-01-06', progress: 0, dependsOn: [] } });
  assert.equal(late.status, 422); assert.match((await late.json()).fields.finish, /reporting date 01\/05\/2027/);
  const saved = await (await h.request('/api/workspace/save-task', { mode: 'create', expectedRevision: goal.workspace.revision, task: { title: 'Offline task', owner: 'Sample owner', start: '2027-01-04', finish: '2027-01-05', progress: .5, type: 'task', parentId, dependsOn: [] } })).json();
  assert.equal(saved.workspace.dirty, false);
  assert.match(await readFile(saved.workspace.files.register, 'utf8'), /Offline task/);
  assert.equal((await h.request('/api/workspace/file', { key: '../private' })).status, 400);
  await h.request('/api/workspace/file', { key: 'folder' }); assert.equal(shown, saved.workspace.folder);
  await h.request('/api/workspace/file', { key: 'register' }); assert.equal(opened, saved.workspace.files.register);
  const reopened = await (await h.request('/api/workspace/open', { projectId: created.projects.projects[0].id })).json();
  assert.equal(reopened.workspace.project.tasks.length, 2); assert.equal(reopened.workspace.project.tasks[0].reportingDate, '2027-01-05');
  assert.equal(reopened.workspace.project.tasks[1].title, 'Offline task');
  const preview = await (await h.request('/api/project?sample=workspace')).json(); assert.equal(preview.result.completion, .5);
  const taskId = saved.workspace.project.tasks[1].id;
  const updated = await (await h.request('/api/workspace/task', { mode: 'update', task: { id: taskId, title: 'Changed through task endpoint' } })).json();
  assert.equal(updated.workspace.dirty, false); assert.match(await readFile(h.workspace.snapshot().files.register, 'utf8'), /Changed through task endpoint/);
  const removed = await (await h.request('/api/workspace/remove-task', { id: taskId })).json();
  assert.equal(removed.workspace.project.tasks.length, 1); assert.doesNotMatch(await readFile(h.workspace.snapshot().files.register, 'utf8'), /Changed through task endpoint/);
});

test('HTTP model calls autosave requested changes without a save tool', async t => {
  const call = (name, args, id) => ({ status: 'completed', output: [{ type: 'function_call', namespace: 'project', name, call_id: id, arguments: JSON.stringify(args) }] });
  const h = await harness(t, {
    projectAccess: { chooseParent: async () => h.dataDir },
    bufferedResponses: [
      call('add_task', { title: 'Model milestone', owner: 'Synthetic owner', type: 'milestone', parent_id: '', reporting_date: '2027-01-05', start: '', finish: '', progress_percent: 0, depends_on: [] }, 'milestone'),
      call('add_task', { title: 'Model task', owner: 'Synthetic owner', type: 'task', parent_id: '1', reporting_date: '', start: '2027-01-04', finish: '2027-01-05', progress_percent: 20, depends_on: [] }, 'add'),
      call('validate_project', {}, 'validate'),
      { status: 'completed', output: [answer('Saved and checked the register.')] }
    ]
  });
  await h.request('/api/workspace/create', { name: 'Model Test', description: '', template: 'empty', teams: [{ id: randomUUID(), name: 'Project team', members: [{ id: randomUUID(), name: 'Synthetic owner' }] }] });
  await h.login();
  const response = await h.request('/api/chat', { message: 'Add a synthetic milestone and task.', model: 'model-test', sampleId: 'workspace' });
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  assert.equal(events.at(-1).type, 'done');
  assert.equal(events.filter(e => e.type === 'workspace_update').length, 2);
  assert.ok(events.filter(e => e.type === 'workspace_update').every(e => e.workspace.dirty === false));
  assert.equal(events.find(e => e.type === 'tool_result').result.status, 'PASS');
  assert.match(await readFile(h.workspace.snapshot().files.register, 'utf8'), /Model task/);
  const outputs = h.config.responseCalls.at(-1).input.filter(i => i.type === 'function_call_output');
  assert.ok(outputs.every(i => !i.output.includes(h.dataDir.replaceAll('\\', '\\\\'))));
});

test('an accepted model change stays saved when its following response fails', async t => {
  const h = await harness(t, {
    projectAccess: { chooseParent: async () => h.dataDir },
    bufferedResponses: [
      { status: 'completed', output: [{ type: 'function_call', namespace: 'project', name: 'add_task', call_id: 'autosaved-goal', arguments: JSON.stringify({ title: 'Persisted before response failure', owner: 'QA', type: 'milestone', parent_id: '', reporting_date: '2027-01-05', start: '', finish: '', progress_percent: 0, depends_on: [] }) }] },
      { status: 'incomplete', output: [] }
    ]
  });
  await h.request('/api/workspace/create', { name: 'Interrupted Response', description: '', template: 'empty', teams: [{ id: randomUUID(), name: 'Project team', members: [{ id: randomUUID(), name: 'QA' }] }] }); await h.login();
  const response = await h.request('/api/chat', { message: 'Add the milestone.', model: 'model-test', sampleId: 'workspace' });
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  assert.equal(events.at(-1).type, 'error'); assert.equal(h.workspace.snapshot().dirty, false);
  assert.equal(events.filter(e => e.type === 'workspace_update').length, 1);
  assert.match(await readFile(h.workspace.snapshot().files.register, 'utf8'), /Persisted before response failure/);
});

test('saved-project selection avoids the chooser, imports once, and restores on application startup', async t => {
  let chooserCalls = 0;
  const h = await harness(t, { projectAccess: {
    chooseParent: async () => h.dataDir,
    chooseProjectFile: async () => { chooserCalls++; return h.workspace.snapshot().files.project; }
  } });
  const alpha = await (await h.request('/api/workspace/create', { name: 'Saved Alpha', description: '', template: 'empty' })).json();
  await h.request('/api/workspace/create', { name: 'Saved Beta', description: '', template: 'empty' });
  const listed = await (await h.request('/api/projects')).json(); assert.equal(listed.projects.projects.length, 2);
  const alphaId = alpha.projects.projects[0].id;
  const selected = await (await h.request('/api/workspace/open', { projectId: alphaId, path: 'ignored-arbitrary-path' })).json();
  assert.equal(selected.workspace.project.name, 'Saved Alpha'); assert.equal(chooserCalls, 0);
  assert.equal((await h.request('/api/workspace/open', { projectId: 'unknown' })).status, 404);
  assert.equal(h.workspace.snapshot().project.name, 'Saved Alpha');
  const imported = await (await h.request('/api/workspace/import', {})).json(); assert.equal(chooserCalls, 1); assert.equal(imported.projects.projects.length, 2);
  assert.equal(imported.projects.projects[0].id, alphaId);
  const restarted = await createApplication({ dataDir: h.dataDir, projectAccess: {} });
  const origin = await restarted.listen(0);
  try {
    const session = await (await fetch(`${origin}/api/session`)).json();
    assert.equal(session.workspace.project.name, 'Saved Alpha'); assert.equal(session.projects.projects.length, 2);
    assert.equal(session.projects.projects.find(p => p.current).id, alphaId);
  } finally { restarted.server.closeAllConnections(); await new Promise(resolve => restarted.server.close(resolve)); }
});

test('startup exposes an unavailable last project without silently opening another saved project', async t => {
  const h = await harness(t, { projectAccess: { chooseParent: async () => h.dataDir } });
  await h.request('/api/workspace/create', { name: 'Available Project', description: '', template: 'empty' });
  const missing = await (await h.request('/api/workspace/create', { name: 'Missing Project', description: '', template: 'empty' })).json();
  await rm(missing.workspace.files.project);
  const restarted = await createApplication({ dataDir: h.dataDir, projectAccess: {} });
  const origin = await restarted.listen(0);
  try {
    const session = await (await fetch(`${origin}/api/session`)).json();
    assert.equal(session.workspace, null); assert.match(session.projects.restoreError, /Missing Project/);
    assert.equal(session.projects.projects.length, 2); assert.equal(session.projects.projects.find(p => p.name === 'Missing Project').available, false);
  } finally { restarted.server.closeAllConnections(); await new Promise(resolve => restarted.server.close(resolve)); }
});


test('signed-out Add Item API validates and saves a nested hierarchy as one operation', async t => {
  const h = await harness(t, { projectAccess: { chooseParent: async () => h.dataDir } });
  const created = await (await h.request('/api/workspace/create', { name: 'Builder API', description: '', template: 'empty' })).json();
  const items = [{ id: 'M-BATCH', title: 'Builder milestone', owner: '', type: 'milestone', parentId: null, reportingDate: '2027-01-31', start: '', finish: '', progress: 0, dependsOn: [] }, { id: 'T-BATCH', title: 'Builder task', owner: '', type: 'task', parentId: 'M-BATCH', start: '', finish: '', progress: 0, dependsOn: [] }, { id: 'S-BATCH', title: '', owner: '', type: 'subtask', parentId: 'T-BATCH', start: '2027-01-04', finish: '2027-01-05', progress: 0, dependsOn: [] }];
  const rejected = await h.request('/api/workspace/add-items', { items, expectedRevision: created.workspace.revision }); assert.equal(rejected.status, 422); assert.ok((await rejected.json()).fields['S-BATCH'].title); assert.equal(h.workspace.snapshot().project.tasks.length, 0);
  items[2].title = 'Builder subtask';
  const response = await h.request('/api/workspace/add-items', { items, expectedRevision: created.workspace.revision }); assert.equal(response.status, 200); const saved = (await response.json()).workspace;
  assert.equal(saved.project.tasks.length, 3); assert.equal(saved.project.tasks[2].number, '1.1.1'); assert.equal(saved.dirty, false); assert.match(await readFile(saved.files.register, 'utf8'), /Builder subtask/);
  assert.equal((await h.request('/api/workspace/add-items', { items: [], expectedRevision: saved.revision })).status, 400);
});


test('HTTP percentage and Complete updates reject unfinished predecessors before persisting', async t => {
  const h = await harness(t, { projectAccess: { chooseParent: async () => h.dataDir } }); await h.request('/api/workspace/create', { name: 'Completion gate', description: '', template: 'empty' });
  const items = [{ id: 'M', title: 'Goal', owner: 'QA', type: 'milestone', parentId: null, reportingDate: '2027-01-31', progress: 0, dependsOn: [] }, { id: 'P', title: 'Predecessor', owner: 'QA', type: 'task', parentId: 'M', start: '2027-01-04', finish: '2027-01-05', progress: .5, dependsOn: [] }, { id: 'S', title: 'Successor', owner: 'QA', type: 'task', parentId: 'M', start: '2027-01-05', finish: '2027-01-06', progress: 0, dependsOn: ['P'] }];
  const created = (await(await h.request('/api/workspace/add-items', { items })).json()).workspace, before = await readFile(created.files.register);
  const failed = await h.request('/api/workspace/save-task', { mode: 'update', task: { id: 'S', progress: 1 }, expectedRevision: created.revision }); assert.equal(failed.status, 422); assert.match((await failed.json()).fields.progress, /Predecessor/); assert.deepEqual(await readFile(created.files.register), before);
  const predecessor = (await(await h.request('/api/workspace/save-task', { mode: 'update', task: { id: 'P', progress: 1 } })).json()).workspace;
  const success = await h.request('/api/workspace/save-task', { mode: 'update', task: { id: 'S', progress: 1 }, expectedRevision: predecessor.revision }); assert.equal(success.status, 200); assert.equal((await success.json()).workspace.project.tasks.find(t => t.id === 'S').progress, 1);
});

test('signed-out item notes, custom file filters and native-selected links save and open only registered files', async t => {
  let chosen = null, filters, opened, revealed;
  const h = await harness(t, { projectAccess: { chooseParent: async () => h.dataDir, chooseItemFiles: async value => { filters = value; return chosen; }, openFile: async file => { opened = file; }, revealFile: async file => { revealed = file; } } });
  await h.request('/api/workspace/create', { name: 'Evidence links', description: '', template: 'baseline' });
  let state = h.workspace.snapshot(); const id = state.project.tasks[1].id;
  const note = await h.request('/api/workspace/item-record', { itemId: id, action: 'add-note', text: 'Observed the result.', expectedRevision: state.revision }); assert.equal(note.status, 200); state = (await note.json()).workspace;
  const added = await h.request('/api/workspace/file-type', { name: 'Casino simulations', extensions: '.cas', expectedRevision: state.revision }); assert.equal(added.status, 200); state = (await added.json()).workspace;
  const typeId = state.project.fileTypes[0].id, before = await readFile(state.files.project);
  const canceled = await h.request('/api/workspace/link-files', { itemId: id, typeId, expectedRevision: state.revision, paths: ['C:\\not-authorized.cas'] }); assert.equal((await canceled.json()).canceled, true); assert.deepEqual(await readFile(state.files.project), before); assert.deepEqual(filters[0], { name: 'Casino simulations', extensions: ['cas'] });
  const selected = path.join(h.dataDir, 'actual.cas'); await writeFile(selected, 'private file contents not read by model'); chosen = [selected];
  const linked = await h.request('/api/workspace/link-files', { itemId: id, typeId, expectedRevision: state.revision, path: 'C:\\ignored.cas' }); assert.equal(linked.status, 200); state = (await linked.json()).workspace;
  const fileId = state.project.itemRecords[id].files[0].id;
  assert.equal((await h.request('/api/workspace/linked-file', { itemId: id, fileId: 'unknown', action: 'open', path: selected })).status, 404); assert.equal(opened, undefined);
  assert.equal((await h.request('/api/workspace/linked-file', { itemId: id, fileId, action: 'open' })).status, 200); assert.equal(opened, await realpath(selected));
  await h.request('/api/workspace/linked-file', { itemId: id, fileId, action: 'reveal' }); assert.equal(revealed, await realpath(selected));
  const reopened = await h.workspace.reload(); assert.equal(reopened.project.itemRecords[id].notes[0].text, 'Observed the result.'); assert.equal(reopened.project.itemRecords[id].files[0].name, 'actual.cas');
  assert.equal((await h.request('/api/workspace/link-files', { itemId: id, typeId: 'invalid', expectedRevision: h.workspace.revision })).status, 400);
});

test('a native file picker result cannot attach to a different project after selection changes', async t => {
  const h = await harness(t, { projectAccess: { chooseParent: async () => h.dataDir, chooseItemFiles: async () => { const file = path.join(h.dataDir, 'selected.cas'); await writeFile(file, 'test'); await h.workspace.create(h.dataDir, { name: 'Switched project', sampleId: 'baseline' }); return [file]; } } });
  await h.request('/api/workspace/create', { name: 'Original project', description: '', template: 'baseline' }); const state = h.workspace.snapshot();
  const result = await h.request('/api/workspace/link-files', { itemId: state.project.tasks[1].id, typeId: 'all', expectedRevision: state.revision }); assert.equal(result.status, 409); assert.deepEqual(h.workspace.snapshot().project.itemRecords, {});
});

test('Drive project configuration, portable copying and creation use only the chosen synced root', async t => {
  let root = null, localChoosers = 0;
  const h = await harness(t, { projectAccess: { chooseParent: async () => { localChoosers++; return h.dataDir; }, chooseDriveRoot: async () => root, driveDesktopStatus: async () => ({ installed: true }), openDriveDesktop: async () => {} } });
  await h.request('/api/workspace/create', { name: 'Original local', description: '', template: 'baseline' });
  assert.equal((await(await h.request('/api/workspace/drive-folder', {})).json()).canceled, true);
  root = path.join(h.dataDir, 'Drive projects'); await mkdir(root);
  assert.equal((await h.request('/api/workspace/drive-folder', {}, { 'x-ea-csrf': 'wrong' })).status, 403);
  const configured = await(await h.request('/api/workspace/drive-folder', { root: 'C:\\ignored-unselected-folder' })).json(); assert.equal(configured.projects.drive.root, await realpath(root)); assert.equal(configured.projects.drive.available, true);
  const original = h.workspace.snapshot(), file = path.join(h.dataDir, 'Simulation.cas'); await writeFile(file, 'synthetic simulation'); await h.workspace.linkFiles('T-02', [file]); await h.workspace.changeItemRecord('T-02', 'add-note', { text: 'Portable evidence note' });
  const before = await readFile(original.files.project), csv = await readFile(original.files.register);
  const response = await h.request('/api/workspace/copy-to-drive', { folderName: 'Drive copy', includeLinkedFiles: true, expectedRevision: h.workspace.revision, root: 'C:\\ignored-root' }); assert.equal(response.status, 200); const copied = await response.json();
  assert.equal(copied.workspace.folder, path.join(await realpath(root), 'Drive copy')); assert.equal(copied.originalPreserved, true); assert.equal(copied.copiedExternalFiles, 1); assert.equal(copied.workspace.project.itemRecords['T-02'].notes[0].text, 'Portable evidence note');
  assert.equal(await readFile(path.join(copied.workspace.folder, copied.workspace.project.itemRecords['T-02'].files[0].path), 'utf8'), 'synthetic simulation'); assert.deepEqual(await readFile(original.files.project), before); assert.deepEqual(await readFile(original.files.register), csv);
  assert.ok(copied.projects.projects.some(project => project.current && project.storage === 'google-drive'));
  const fresh = await h.request('/api/workspace/create', { name: 'New cloud project', description: '', template: 'empty', storage: 'google-drive' }); assert.equal(fresh.status, 200); assert.equal((await fresh.json()).workspace.folder, path.join(await realpath(root), 'New cloud project')); assert.equal(localChoosers, 1);
  const projectList = await(await h.request('/api/projects')).json(); assert.equal(projectList.projects.projects.length, 3); assert.equal(projectList.projects.drive.desktop.installed, true);
});

test('Drive copies fail visibly on missing evidence or unavailable roots without silently falling back to local storage', async t => {
  let root;
  const h = await harness(t, { projectAccess: { chooseParent: async () => h.dataDir, chooseDriveRoot: async () => root } });
  await h.request('/api/workspace/create', { name: 'Original', description: '', template: 'baseline' });
  assert.equal((await h.request('/api/workspace/create', { name: 'No Drive', description: '', template: 'empty', storage: 'google-drive' })).status, 400);
  root = path.join(h.dataDir, 'Drive projects'); await mkdir(root); await h.request('/api/workspace/drive-folder', {});
  const file = path.join(h.dataDir, 'Missing.cas'); await writeFile(file, 'synthetic'); await h.workspace.linkFiles('T-02', [file]); await rename(file, file + '.moved');
  const original = h.workspace.snapshot(), before = await readFile(original.files.project);
  const failed = await h.request('/api/workspace/copy-to-drive', { folderName: 'Failed copy', includeLinkedFiles: true, expectedRevision: original.revision }); assert.equal(failed.status, 409); assert.match((await failed.json()).error, /Missing.cas/); assert.deepEqual(await readFile(original.files.project), before); assert.deepEqual(await readdir(root), []); assert.equal(h.workspace.snapshot().folder, original.folder);
  await rename(root, root + '-offline'); const unavailable = await h.request('/api/workspace/create', { name: 'Offline', description: '', template: 'empty', storage: 'google-drive' }); assert.equal(unavailable.status, 409); assert.equal(h.workspace.snapshot().folder, original.folder);
  const list = await(await h.request('/api/projects')).json(); assert.equal(list.projects.drive.configured, true); assert.equal(list.projects.drive.available, false);
});
