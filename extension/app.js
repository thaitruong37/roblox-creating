import { createClient, createLog, FlowError } from './core.js';
import { signupOnOfficialPage } from './official-client.js';

const $ = id => document.getElementById(id);
const messages = {
  INVALID_USERNAME: 'Tên người dùng cần 3–20 ký tự chữ, số hoặc dấu gạch dưới.',
  INVALID_PASSWORD: 'Mật khẩu cần ít nhất 8 ký tự.',
  INVALID_BIRTHDAY: 'Ngày sinh không hợp lệ.',
  INVALID_GENDER: 'Giá trị giới tính không hợp lệ.',
  CONSENT_REQUIRED: 'Cần đọc và đồng ý điều khoản trước khi gửi.',
  AGREEMENTS_REQUIRED: 'Cần tải điều khoản hiện tại.',
  AGREEMENTS_SCHEMA_CHANGED: 'Cấu trúc điều khoản đã thay đổi; dừng để tránh gửi sai.',
  VALIDATION_SCHEMA_CHANGED: 'Cấu trúc phản hồi kiểm tra đã thay đổi.',
  USERNAME_REJECTED: 'Roblox từ chối tên người dùng. Xem mã kiểm tra trong log.',
  PASSWORD_REJECTED: 'Roblox từ chối mật khẩu. Xem mã kiểm tra trong log.',
  INVALID_NONCE: 'Nonce xác thực không hợp lệ; không gửi đăng ký.',
  CHALLENGE_REQUIRED: 'Roblox yêu cầu CAPTCHA/challenge. Đã dừng, chưa xác nhận tạo tài khoản. Không tự giải hoặc tự gửi lại.',
  RATE_LIMITED: 'Roblox giới hạn tần suất (429). Không tự thử lại.',
  NETWORK_OR_TIMEOUT: 'Lỗi mạng hoặc hết thời gian. Nếu đã gửi signup, kết quả có thể chưa xác định; hãy kiểm tra trước khi thử lại.',
  CANCELLED: 'Đã dừng ở phía extension. Request đã gửi có thể vẫn được máy chủ xử lý.',
  INVALID_JSON: 'Phản hồi không phải JSON hợp lệ.',
  SIGNUP_RESPONSE_UNCONFIRMED: 'API trả thành công HTTP nhưng chưa xác nhận được userId; không tự thử lại.',
  INTERNAL_ERROR: 'Lỗi nội bộ; dữ liệu lỗi thô không được ghi để tránh lộ bí mật.',
  EXTENSION_REQUIRED: 'Cần mở giao diện từ extension đã cài trong Chrome/Edge.',
  OFFICIAL_PAGE_UNAVAILABLE: 'Không kết nối được trang Roblox. Kiểm tra tab vừa mở và kết nối mạng; chưa gửi lại đăng ký.',
  OFFICIAL_TAB_FAILED: 'Không điều khiển được tab Roblox. Kiểm tra trang và reload extension trước khi thử lại.',
  OFFICIAL_TAB_CLOSED: 'Tab Roblox đã đóng. Chưa xác nhận kết quả đăng ký.',
  OFFICIAL_FORM_CHANGED: 'Form không khớp hoặc Roblox chưa cho phép gửi. Kiểm tra lỗi, trường bổ sung hoặc tài khoản đang đăng nhập trong tab Roblox; tool không ép gửi.',
  OFFICIAL_INVALID_INPUT: 'Thông tin nhập không hợp lệ; chưa gửi đăng ký.',
  OFFICIAL_TIMEOUT: 'Hết thời gian theo dõi (10 phút). Tab Roblox vẫn mở; kiểm tra kết quả trước khi thử lại.',
};

let agreements = [];
let controller;
const runId = crypto.randomUUID();
const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(selected, focus = false) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (focus) selected.focus();
  if (selected.id === 'tab-logs') $('log-scroll').scrollTop = $('log-scroll').scrollHeight;
}
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    selectTab(tabs[next], true);
  });
}

const eventLabels = {
  'flow.start': 'Bắt đầu', 'flow.end': 'Kết thúc',
  'request.start': 'Gửi yêu cầu', 'request.end': 'Nhận phản hồi',
  'request.failed': 'Lỗi kết nối', 'verification.required': 'Cần xác minh',
  'csrf.retry': 'Làm mới CSRF', 'validation.result': 'Kiểm tra dữ liệu',
  'intent.ready': 'Sẵn sàng xác thực', 'signup.result': 'Kết quả đăng ký',
  'official.opened': 'Đã mở Roblox', 'official.filled': 'Đã điền form',
  'official.submitted': 'Đã bấm đăng ký', 'official.response': 'Phản hồi trang Roblox',
};
const stepLabels = { agreements: 'Điều khoản', username: 'Tên người dùng', password: 'Mật khẩu', nonce: 'Nonce', signup: 'Đăng ký' };
function renderLog() {
  const scroll = $('log-scroll');
  const atBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;
  const fragment = document.createDocumentFragment();
  for (const entry of log.entries) {
    const row = document.createElement('tr');
    const failed = (entry.status >= 400 && ['request.end', 'official.response'].includes(entry.event)) ||
      ['request.failed', 'verification.required'].includes(entry.event) ||
      (entry.event === 'flow.end' && entry.outcome !== 'COMPLETED') ||
      (entry.event === 'validation.result' && entry.code !== 0);
    row.dataset.level = failed ? 'error' : entry.outcome === 'COMPLETED' ? 'success' : 'info';
    const result = [entry.status === undefined ? '' : `HTTP ${entry.status}`,
      entry.code === undefined ? '' : `Mã ${entry.code}`, entry.outcome ?? '',
      entry.challengeType ? `Loại: ${entry.challengeType}` : '',
      entry.challengeHeaders === 'partial' ? 'Thiếu header challenge' : '',
      entry.attempt > 1 ? `Lần ${entry.attempt}` : ''].filter(Boolean).join(' · ') || '—';
    for (const value of [new Date(entry.time).toLocaleTimeString('vi-VN', { hour12: false }),
      eventLabels[entry.event] ?? entry.event, stepLabels[entry.step] ?? '—', result,
      entry.durationMs === undefined ? '—' : `${entry.durationMs} ms`]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    row.lastElementChild.className = 'numeric';
    fragment.append(row);
  }
  $('logs').replaceChildren(fragment);
  $('log-count').textContent = String(log.entries.length);
  $('log-empty').hidden = log.entries.length > 0;
  if (atBottom) scroll.scrollTop = scroll.scrollHeight;
}
const log = createLog(renderLog);
function setStatus(message, state) {
  $('status').textContent = message;
  $('status-box').dataset.state = state;
}
$('birthday').max = new Date().toISOString().slice(0, 10);

async function run(job) {
  if (controller) return;
  controller = new AbortController();
  $('fields').disabled = true;
  $('cancel').disabled = false;
  $('clear').disabled = true;
  setStatus('Đang xử lý…', 'busy');
  $('panel-create').setAttribute('aria-busy', 'true');
  log.add('flow.start');
  try {
    await job(createClient({ log, signal: controller.signal }));
    log.add('flow.end', { outcome: 'COMPLETED' });
  } catch (error) {
    const code = error instanceof FlowError ? error.code : 'INTERNAL_ERROR';
    log.add('flow.end', { outcome: code });
    const message = code === 'CHALLENGE_REQUIRED' && error.challengeType === 'captchav2'
      ? 'Roblox yêu cầu CAPTCHA (captchav2). Chưa tạo xong tài khoản; bản này không tự giải. Mở Roblox để đăng ký/xác minh trong luồng riêng.'
      : messages[code] ?? `API trả lỗi ${/^HTTP_\d{3}$/.test(code) ? code : 'không xác định'}. Xem nhật ký để biết chi tiết.`;
    setStatus(message, code === 'CANCELLED' ? 'idle' : 'error');
  } finally {
    $('password').value = '';
    controller = undefined;
    $('fields').disabled = false;
    $('cancel').disabled = true;
    $('clear').disabled = false;
    $('submit').disabled = !agreements.length;
    $('panel-create').setAttribute('aria-busy', 'false');
  }
}

$('load-agreements').addEventListener('click', () => run(async client => {
  agreements = [];
  $('agreements').replaceChildren();
  $('consent').checked = false;
  $('consent').disabled = true;
  const loaded = await client.agreements();
  for (const agreement of loaded) {
    const paragraph = document.createElement('p');
    const link = document.createElement('a');
    link.href = agreement.displayUrl;
    link.textContent = agreement.agreementType;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    paragraph.append(link, document.createTextNode(` — ${agreement.agreementBodyText}`));
    $('agreements').append(paragraph);
  }
  agreements = loaded;
  $('consent').disabled = false;
  setStatus('Đã tải điều khoản. Đọc và đồng ý trước khi gửi.', 'success');
  $('load-agreements').textContent = 'Tải lại';
}));

$('signup-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = {
    username: $('username').value.trim(), password: $('password').value,
    birthday: $('birthday').value, gender: Number($('gender').value), consent: $('consent').checked,
  };
  void run(async () => {
    const result = await signupOnOfficialPage(input, {
      signal: controller.signal,
      onProgress(entry) {
        log.add(entry.event, entry);
        if (entry.event === 'official.filled') { $('password').value = ''; input.password = ''; }
        if (entry.event === 'official.opened') setStatus('Đã mở tab Roblox. Đang chờ form đăng ký…', 'busy');
        if (entry.event === 'official.submitted') setStatus('Đã gửi từ trang Roblox. Nếu có CAPTCHA, hoàn tất trong tab Roblox.', 'busy');
        if (entry.event === 'verification.required') setStatus('Đang chờ xác minh trong tab Roblox. Anh hoàn tất CAPTCHA tại đó; tool tiếp tục theo dõi kết quả.', 'busy');
      },
    });
    setStatus(`Trang Roblox trả signup thành công, userId: ${result.userId}. Chưa kiểm tra đăng nhập.`, 'success');
  }).finally(() => { input.password = ''; });
});
$('cancel').addEventListener('click', () => controller?.abort());
$('clear').addEventListener('click', () => { log.entries.length = 0; renderLog(); });
$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: '0.2.0', runId, entries: log.entries }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `roblox-signup-${runId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener('pagehide', () => { controller?.abort(); $('password').value = ''; });
