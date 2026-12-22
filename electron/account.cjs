const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const PRODUCT = 'manim-studio';
const WEEK = 7 * 86400000;
const CLOCK_SKEW = 120000;

function allowed(user, lastSeen, now = Date.now()) {
  if (!user || user.product_key !== PRODUCT) return false;
  const verified = Date.parse(user.verified_at);
  const until = Math.min(Date.parse(user.offline_until), verified + WEEK);
  const seen = lastSeen == null ? verified : Date.parse(lastSeen);
  return Number.isFinite(verified) && Number.isFinite(until) && Number.isFinite(seen)
    && verified <= now + CLOCK_SKEW && seen <= now + CLOCK_SKEW && now < until;
}

class AccountError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

class Account {
  constructor({ file, vault, send, signer = async () => ({}), now = Date.now, diagnostics = () => {} }) {
    this.file = file; this.vault = vault; this.send = send || this.transport;
    this.now = now; this.state = {}; this.offline = false; this.warning = '';
    this.signer = signer; this.diagnostics = diagnostics;
    this.pending = null; this.lastAttempt = 0; this.verified = false;
  }
  async transport(route, method = 'GET', body, access) {
    let response;
    try {
      const encoded = body === undefined ? undefined : JSON.stringify(body);
      const proof = await this.signer({ action: 'sign', method, path: route, body: Buffer.from(encoded || '').toString('base64') });
      response = await fetch('https://astereve.com' + route, {
        method, redirect: 'error', signal: AbortSignal.timeout(route.startsWith('/v1/cloud/') ? 120000 : 12000),
        headers: { 'Content-Type': 'application/json', ...proof, ...(access ? { Authorization: 'Bearer ' + access } : {}) },
        body: encoded,
      });
    } catch { throw new AccountError(route.startsWith('/v1/cloud/') ? '请求结果尚未确认，未自动重试。请先到账号中心核对记录，避免重复提交。' : '暂时无法连接账号服务，请检查网络后重试'); }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const detail = typeof payload?.detail === 'string' ? payload.detail : '';
      const messages = { 401: '邮箱或密码错误，或登录已失效', 403: '尚未开通本软件、授权已到期或账号不可用，请联系开发者',
        404: '后台尚未启用 Manim Studio，请联系开发者', 409: '已达到设备上限，请在账号中心移除旧设备', 429: '操作频繁，请稍后再试' };
      const cloudMessage = route.startsWith('/v1/cloud/') ? ({402:'共享积分不足，请到账号中心查看或购买。',429:'服务繁忙或已达使用上限，请稍后再试；本次未自动重试。'})[response.status] : '';
      throw new AccountError(cloudMessage || detail || messages[response.status] || '账号服务暂时不可用', response.status);
    }
    if (response.status === 204) return {};
    try { return await response.json(); }
    catch { throw new AccountError('账号服务响应异常，请稍后重试', 502); }
  }
  report(event) { try { this.diagnostics(event); } catch {} }
  load() {
    this.verified = false;
    let stage = "vault";
    try {
      if (!this.vault.isEncryptionAvailable()) throw new Error('vault');
      stage = "read"; const encrypted = fs.readFileSync(this.file);
      stage = "decrypt"; const decoded = this.vault.decryptString(encrypted);
      stage = "parse"; this.state = JSON.parse(decoded);
      this.report({ event: "load", ok: true, hasAccess: Boolean(this.state?.access), hasRefresh: Boolean(this.state?.refresh) });
    } catch (error) { this.report({ event: "load", ok: false, stage, code: /^[A-Z0-9_]+$/.test(error?.code || "") ? error.code : "UNSPECIFIED" }); this.state = {}; }
    if (!this.state || typeof this.state !== 'object') this.state = {};
    if (!this.state.device_id && process.platform === 'darwin') {
      try {
        const device = this.vault.decryptString(fs.readFileSync(this.file + '.device'));
        if (/^[a-f0-9-]{36}$/.test(device)) this.state.device_id = device;
      } catch { /* First use or a different Keychain. */ }
    }
    this.state.device_id ||= crypto.randomUUID();
  }
  persist() {
    try {
      if (!this.vault.isEncryptionAvailable()) throw new Error('vault');
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      // A logout clears all tokens, not the installation's random device ID.
      if (process.platform === 'darwin') {
        fs.writeFileSync(this.file + '.device.tmp', this.vault.encryptString(this.state.device_id), { mode: 0o600 });
        fs.renameSync(this.file + '.device.tmp', this.file + '.device');
      }
      const temporary = this.file + '.tmp';
      fs.writeFileSync(temporary, this.vault.encryptString(JSON.stringify(this.state)), { mode: 0o600 });
      fs.renameSync(temporary, this.file);
      this.warning = ''; this.report({ event: 'persist', ok: true });
    } catch { this.report({ event: 'persist', ok: false }); this.warning = '系统安全存储不可用，本次退出后需要重新登录。'; }
  }
  clear() {
    this.verified = false;
    this.state = { device_id: this.state.device_id || crypto.randomUUID() };
    this.offline = false;
    try { fs.unlinkSync(this.file); }
    catch (error) { if (error.code !== 'ENOENT') this.warning = '无法清除本机凭据，请在账号中心移除此设备。'; }
  }
  snapshot() {
    const signedIn = this.verified && Boolean(this.state.access && this.state.refresh) && allowed(this.state.user, this.state.last_seen, this.now());
    return { signedIn, offline: signedIn && this.offline, email: signedIn ? this.state.user.email : '',
      offlineUntil: signedIn ? this.state.user.offline_until : '', warning: this.warning };
  }
  accept(user) {
    if (!allowed(user, null, this.now())) throw new AccountError('授权信息无效或到期，请检查系统时间并联系开发者', 403);
    this.verified = true;
    this.lastAttempt = this.now();
    this.state.user = user; this.state.last_seen = new Date(this.now()).toISOString();
    this.offline = false; this.persist();
    return this.snapshot();
  }
  async login(email, password) {
    this.clear();
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || password.length > 128 || !password) {
      throw new AccountError('请输入有效邮箱和密码', 422);
    }
    try {
      const tokens = await this.send('/v1/auth/login', 'POST', { email: email.trim(), password,
        product_key: PRODUCT, device_id: this.state.device_id, device_name: 'Manim Studio · ' + process.platform });
      this.state.access = tokens.access_token; this.state.refresh = tokens.refresh_token;
      return this.accept(await this.send('/v1/me', 'GET', undefined, this.state.access));
    } catch (error) { this.clear(); throw error; }
  }
  async verify() {
    if (this.pending) return this.pending;
    this.pending = this.verifyOnce();
    try { return await this.pending; } finally { this.pending = null; }
  }
  async verifyOnce() {
    this.verified = false;
    if (!this.state.access || !this.state.refresh) return this.snapshot();
    const session = this.state;
    let rejected = false;
    try {
      let user;
      try { user = await this.send('/v1/me', 'GET', undefined, this.state.access); }
      catch (error) {
        if (error.status !== 401) throw error;
        rejected = true;
        const tokens = await this.send('/v1/auth/refresh', 'POST', { refresh_token: this.state.refresh });
        if (this.state !== session) throw new AccountError('会话已切换', 401);
        this.state.access = tokens.access_token; this.state.refresh = tokens.refresh_token;
        this.persist();
        user = await this.send('/v1/me', 'GET', undefined, this.state.access);
      }
      if (this.state !== session) throw new AccountError('会话已切换', 401);
      return this.accept(user);
    } catch (error) {
      if (this.state !== session) throw error;
      if (error instanceof AccountError && ([0, 408, 425, 429].includes(error.status) || error.status >= 500)) {
        // Retain encrypted credentials for retry, never grant access on a network error.
        throw error;
      }
      this.report({ event: "verify-rejected", status: Number(error.status) || 0, accessRejected: rejected });
      this.clear();
      throw error;
    }
  }
  async restore() {
    return this.verify();
  }
  async requireAccess() {
    const age = this.now() - this.lastAttempt;
    if (this.state.access && (this.pending || !this.verified || age < 0 || age >= 300000)) await this.verify();
    if (!this.snapshot().signedIn) throw new AccountError('请登录，或联网重新验证软件授权', 401);
  }
  async billing() {
    if (!this.snapshot().signedIn || !this.state.access) return {status:'unavailable',message:'请先登录账号'};
    try {
      const data = await this.send('/v1/billing/me', 'GET', undefined, this.state.access);
      if (data?.test_only || data?.simulation) return {status:'unavailable',message:'测试数据不作为正式会员信息'};
      if (data?.test_only !== false || data?.simulation !== false) return {status:'unavailable',message:'会员服务准备中'};
      if (!data || !Number.isSafeInteger(data.balance) || data.balance < 0 || !Number.isSafeInteger(data.held) || data.held < 0 || typeof data.unit !== 'string' || typeof data.period !== 'string' || !(data.vip_until === null || (typeof data.vip_until === 'string' && Number.isFinite(Date.parse(data.vip_until))))) throw new Error('invalid billing');
      return {status:'ready',vipUntil:data.vip_until,balance:data.balance,held:data.held,unit:data.unit,period:data.period};
    } catch (error) {
      return {status:'unavailable',message:[404,503].includes(error.status)?'会员服务准备中':error.status===401?'登录已过期，请重新登录后查看会员信息':'暂时无法读取会员信息，请稍后刷新'};
    }
  }
  async logout() {
    this.report({ event: "logout" });
    const refresh = this.state.refresh;
    this.clear();
    if (refresh) { try { await this.send('/v1/auth/logout', 'POST', { refresh_token: refresh }); } catch {} }
    return this.snapshot();
  }
  async bindOwner(email, password) {
    const proof = await this.signer({ action: 'public' });
    if (!proof.public_key) throw new AccountError('无法使用系统安全存储，请联系开发者检查安装包');
    return this.send('/v1/device-binding/begin', 'POST', { email, password, public_key: proof.public_key });
  }
}
module.exports = { Account, AccountError, allowed, PRODUCT, WEEK, CLOCK_SKEW };
