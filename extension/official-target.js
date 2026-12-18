// Selectors measured in the ReactLanding bundle recorded in docs/captcha-research.md.
// Fail closed when these controls change; never force-enable a disabled signup button.
globalThis.RobloxSignupTarget = Object.freeze({
  origin: 'https://www.roblox.com',
  signupOrigin: 'https://auth.roblox.com',
  signupPath: '/v2/signup',
  channel: 'roblox-signup-lab-v1',
  username: '#signup-username',
  password: '#signup-password',
  month: '#MonthDropdown',
  // ReactLanding dp() uses Label.January.slice(6, 9), etc., not numeric month values.
  monthValues: Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']),
  day: '#DayDropdown',
  year: '#YearDropdown',
  male: '#MaleButton',
  female: '#FemaleButton',
  consent: '#signup-checkbox',
  submit: '#signup-button',
  formTimeoutMs: 30000,
  validationTimeoutMs: 15000,
  sessionTimeoutMs: 600000,
});
