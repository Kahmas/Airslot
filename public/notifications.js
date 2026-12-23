// The Notifications card on the Profile page, and keeping this browser's subscription tied to the current login.

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function currentSubscription() {
  if (!supported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return await registration?.pushManager.getSubscription() ?? null;
}

const save = (api, subscription) => api('/api/push/subscriptions', { method: 'POST', body: subscription.toJSON() });

// A login that ran out takes its subscription along, so the next login hands it in again.
export async function keepSubscription(api) {
  try {
    const subscription = await currentSubscription();
    if (subscription && Notification.permission === 'granted') await save(api, subscription);
  } catch {
    // The Profile page still offers to turn notifications on.
  }
}

export async function stopNotifications(api) {
  const subscription = await currentSubscription().catch(() => null);
  if (!subscription) return;
  await api('/api/push/subscriptions', { method: 'DELETE', body: { endpoint: subscription.endpoint } }).catch(() => {});
  await subscription.unsubscribe().catch(() => {});
}

async function subscribe(api) {
  if (await Notification.requestPermission() !== 'granted') {
    throw new Error('Your browser is blocking notifications from Airslot. Allow them in its site settings, then try again.');
  }
  const { publicKey } = await api('/api/push');
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const registration = await navigator.serviceWorker.ready;
  let subscription;
  try {
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  } catch (err) {
    throw new Error(`This browser couldn't turn on notifications. ${err.message}`);
  }
  await save(api, subscription);
}

export function renderNotifications({ h, api, toast }) {
  const status = h('p', { class: 'storage-line', role: 'status' }, 'Checking this device...');
  const hint = h('p', { class: 'field-hint' }, 'Get told on this device when a post fails or misses its time.');
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const actions = h('div', { class: 'slot-actions' });

  async function run(button, busyText, action) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = busyText;
    error.hidden = true;
    try {
      await action();
      await paint();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
    button.disabled = false;
    button.textContent = label;
  }

  const button = (label, busyText, action) => {
    const el = h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => run(el, busyText, action) }, label);
    return el;
  };
  const turnOn = button('Turn on', 'Turning on...', () => subscribe(api));
  const turnOff = button('Turn off', 'Turning off...', () => stopNotifications(api));
  const test = button('Send a test', 'Sending...', async () => {
    await api('/api/push/test', { method: 'POST' });
    toast('Sent. It should arrive within a few seconds.');
  });

  async function paint() {
    if (!supported()) {
      status.textContent = 'Not available in this browser.';
      hint.textContent = isIos()
        ? 'On iPhone and iPad, open Airslot in Safari, tap Share, then Add to Home Screen. Open Airslot from there and come back to this page.'
        : 'Open Airslot in Chrome, Edge, Firefox, or Safari to get told when a post fails.';
      actions.replaceChildren();
      return;
    }
    const on = Boolean(await currentSubscription()) && Notification.permission === 'granted';
    status.textContent = on ? 'On for this device.' : 'Off for this device.';
    actions.replaceChildren(...(on ? [test, turnOff] : [turnOn]));
  }
  paint().catch((err) => { status.textContent = err.message; });

  return h('section', { class: 'card' },
    h('h2', { class: 'card-title' }, 'Notifications'),
    status, hint, error, actions);
}
