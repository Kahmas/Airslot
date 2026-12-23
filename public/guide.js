import { copyText } from './clipboard.js';

// The in-app guide. Addresses come from the running server, so what people copy is always right for this install.
// It walks through every screen people met while connecting real accounts, including the ones that went wrong.

const SECTIONS = {
  start: 'Start here',
  meta: 'Facebook & Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  posting: 'Posting',
  problems: 'Problems',
};

const ADMIN_SECTIONS = {
  people: 'Add a person',
  'setup-meta': 'Setup: Meta',
  'setup-google': 'Setup: Google',
  'setup-tiktok': 'Setup: TikTok',
};

const META_PERMISSIONS = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish'];

export function viewGuide(view, sub, { h, appState, toast }) {
  const isAdmin = appState.user.isAdmin;
  const sections = isAdmin ? { ...SECTIONS, ...ADMIN_SECTIONS } : SECTIONS;
  const section = sections[sub] ? sub : 'start';
  const b = (text) => h('strong', {}, text);
  const link = (text, href) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

  const copyRow = (text, label) => h('div', { class: 'copy-row' },
    h('code', {}, text),
    h('button', { class: 'btn btn-secondary btn-small', type: 'button', 'aria-label': `Copy ${label}`, onclick: (event) => copyText(text, event.currentTarget, toast) }, 'Copy'));

  // For pages that depend on who is logged in. Open uses this browser profile, and Copy lets people pick another one.
  const pageRow = (url, label) => h('div', { class: 'copy-row' },
    h('code', {}, url),
    h('span', { class: 'copy-actions' },
      h('a', { class: 'btn btn-secondary btn-small', href: url, target: '_blank', rel: 'noopener', 'aria-label': `Open ${label}` }, 'Open'),
      h('button', { class: 'btn btn-secondary btn-small', type: 'button', 'aria-label': `Copy the address of ${label}`, onclick: (event) => copyText(url, event.currentTarget, toast) }, 'Copy')));

  const profileNote = () => note(b('Using several browser profiles? '), 'For an address with Open and Copy, copy it into the profile where the right account is logged in. Open uses the profile you are in now.');

  const steps = (...items) => h('ol', { class: 'steps' }, items.map((item) => h('li', {}, item)));
  const bullets = (...items) => h('ul', { class: 'guide-list' }, items.map((item) => h('li', {}, item)));
  const note = (...children) => h('p', { class: 'guide-note' }, children);
  const sub3 = (text) => h('h3', { class: 'part-sub' }, text);

  // What to check after a step, what to do when the screen differs, and what not to press.
  const see = (...children) => h('p', { class: 'step-note step-see' }, b('You should see: '), children);
  const ifSee = (seen, ...children) => h('p', { class: 'step-note step-if' }, b(`If you see ${seen}: `), children);
  const dont = (...children) => h('p', { class: 'step-note step-dont' }, b("Don't: "), children);

  // Numbers the parts and builds the list at the top, so a long guide can be jumped through.
  function guidePage(lead, parts) {
    const visible = parts.filter(Boolean);
    const toc = h('nav', { class: 'card guide-toc', 'aria-labelledby': 'guide-toc-title' },
      h('h2', { class: 'card-title', id: 'guide-toc-title' }, 'In this guide'),
      h('ol', { class: 'toc-list' }, visible.map((part, index) => h('li', {},
        h('button', {
          class: 'toc-link',
          type: 'button',
          onclick: () => {
            const target = document.getElementById(`part-${index + 1}`);
            target.scrollIntoView();
            target.focus({ preventScroll: true });
          },
        }, part.title)))));
    return [
      lead,
      toc,
      visible.map((part, index) => h('section', { class: 'card part', id: `part-${index + 1}`, tabindex: '-1' },
        h('h2', { class: 'card-title' }, `Part ${index + 1}: ${part.title}`),
        part.intro && h('p', { class: 'part-intro' }, part.intro),
        part.body)),
    ];
  }

  const beforeYouStart = (...body) => h('section', { class: 'card part' },
    h('h2', { class: 'card-title' }, 'Before you start'),
    body);

  const serverKeys = (rows) => [
    h('dl', { class: 'keys' }, rows.flatMap(([name, where]) => [h('dt', {}, h('code', {}, name)), h('dd', {}, where)])),
    note(b('Keep the secret values private. '), "Don't paste them into a group chat or a support message. If someone else manages your server, send them through a password manager. Everything below happens on the server."),
    steps(
      ['Log in to your server and open the settings file:', copyRow('sudo nano /etc/airslot/airslot.env', 'the command that opens the settings file')],
      'Use the arrow keys to reach each line, and type the value right after its equals sign, with no spaces.',
      [dont('change any other line in this file.')],
      ['Save with ', b('Ctrl+O'), ', then ', b('Enter'), ', then leave with ', b('Ctrl+X'), '.'],
      ['Restart Airslot so it reads the new values:', copyRow('sudo systemctl restart airslot', 'the restart command')],
      ['Open the ', h('a', { href: '#/accounts' }, 'Accounts page'), ' and reload it.', see('a connect button instead of "Not ready to connect yet".')],
    ),
  ];

  function limitNote() {
    if (appState.accountLimit == null) return null;
    return note(b(`Your limit is ${appState.accountLimit} ${appState.accountLimit === 1 ? 'account' : 'accounts'}, and you have ${appState.accounts.length} connected. `), 'Each Facebook Page, Instagram account, YouTube channel, and TikTok account counts as one, so one Meta sign-in can use two. Your admin can raise it.');
  }

  function connectAction(configured, url, label, setupSection) {
    if (appState.demo) return note('Connecting real accounts is turned off in demo mode.');
    if (configured) return h('a', { class: 'btn btn-primary', href: url }, label);
    if (isAdmin) return note(b('The button appears here once the keys are on the server. '), h('a', { href: `#/guide/${setupSection}` }, 'Follow the setup guide'), ', then reload this page.');
    return note(b('This is not ready yet. '), 'Your admin still needs to finish setting it up.');
  }

  function statusLine(platforms, configured) {
    const names = appState.accounts.filter((account) => platforms.includes(account.platform)).map((account) => account.name);
    if (names.length > 0) {
      return h('p', { class: 'guide-status' },
        h('span', { class: 'pill pill-ok' }, 'Connected'),
        h('span', {}, `${names.join(', ')}. To add one more, go to the "Add another account" part.`));
    }
    return h('p', { class: 'guide-status' },
      h('span', { class: 'pill pill-active' }, 'Not connected'),
      h('span', {}, configured ? 'Start at Part 1 and follow each part in order.' : 'Connecting is not ready yet on this server.'));
  }

  // Where a new person begins: what each platform needs, in the order that avoids dead ends.
  function startGuide() {
    const connected = (platforms) => appState.accounts.filter((account) => platforms.includes(account.platform)).map((account) => account.name);
    const platformRow = (title, href, platforms, text) => {
      const names = connected(platforms);
      return [
        h('dt', {}, h('a', { href }, title)),
        h('dd', {}, names.length > 0 ? [h('span', { class: 'pill pill-ok' }, 'Connected'), ` ${names.join(', ')}`] : text),
      ];
    };
    return guidePage([
      note('Airslot sends one video to your accounts at the time you choose. Connecting takes a while the first time, and only happens once. After that, a post takes about a minute.'),
    ], [
      {
        title: 'Connect your accounts',
        intro: 'Airslot can only post to accounts you connect. Do the ones you use, in any order. Each link opens the steps for that platform.',
        body: [
          h('dl', { class: 'keys' },
            platformRow('Facebook & Instagram', '#/guide/meta', ['facebook', 'instagram'], isAdmin
              ? 'You need a Facebook Page, and a professional Instagram account linked to it.'
              : 'You need a Facebook Page, and a professional Instagram account linked to it. Ask your admin to add your Facebook account as a tester first.'),
            platformRow('YouTube', '#/guide/youtube', ['youtube'], 'You need a Google account with a channel. Nothing is needed from an admin.'),
            platformRow('TikTok', '#/guide/tiktok', ['tiktok'], appState.tiktokApproved
              ? 'Videos arrive in the TikTok inbox, and you post them from the TikTok app. Nothing is needed from an admin.'
              : isAdmin
              ? 'Videos arrive in the TikTok inbox, and you post them from the TikTok app. Only accounts you added as target users can connect.'
              : 'Videos arrive in the TikTok inbox, and you post them from the TikTok app. Ask your admin first, because most accounts can\'t connect yet.')),
          limitNote(),
        ],
      },
      {
        title: 'Make your first post',
        intro: null,
        body: steps(
          ['Click ', b('New post'), ', add your video, and write a caption.'],
          'Choose a time, or Publish now, and which accounts it goes to.',
          ['Watch how it goes on the ', h('a', { href: '#/schedule' }, 'Schedule page'), '. The ', h('a', { href: '#/guide/posting' }, 'Posting guide'), ' explains every status.'],
        ),
      },
      {
        title: 'If something goes wrong',
        intro: null,
        body: bullets(
          ['A failed post shows the reason on the Schedule page. Look for those words in ', h('a', { href: '#/guide/problems' }, 'Problems'), '.'],
          isAdmin ? 'Your other accounts keep working when one platform has a problem.' : 'Your other accounts keep working when one platform has a problem. If Problems says so, or you are stuck, ask your admin.',
        ),
      },
    ]);
  }

  function postingGuide() {
    const statuses = [
      ['Queued', "Waiting for its turn, and it says when it will be sent. Instagram goes 15 minutes before the publish time, YouTube a day before, and TikTok at the publish time. Facebook goes right away. This is normal."],
      ['Uploading, Processing', 'On its way to the platform.'],
      ['Ready', 'The platform has it, and it goes live at the publish time.'],
      ['Scheduled', 'The platform has it, and releases it by itself at the publish time.'],
      ['In inbox', 'TikTok only. It is waiting in the Inbox tab of the TikTok app for you to post it.'],
      ['Published', 'It went live.'],
      ['Retrying', 'The platform had a temporary problem. Airslot tries again by itself, so there is nothing to do.'],
      ['Failed', 'It stopped, and the reason is shown. Fix what it says and click Retry, or click Cancel to take it off the list.'],
      ['Not confirmed', "Facebook or YouTube has the post, but Airslot lost the access it needs to check on it. It can still go live, so don't post it again. Reconnect the account, then click Check again."],
      ['Missed', 'The publish time passed more than 2 hours ago. Click Publish now if you still want it, or Cancel if not.'],
      ['Canceled', 'You took this account out of the post.'],
    ];
    return guidePage([
      note('Once your accounts are connected, this is all you do day to day.'),
    ], [
      {
        title: 'Make a post',
        intro: null,
        body: [
          steps(
            ['Click ', b('New post'), '. Drop your video in, or click ', b('Browse files'), ', and wait for the upload to finish.'],
            ['Write the ', b('Caption'), '. The first line also becomes the YouTube title, which you can change.'],
            ['Under ', b('Publish time'), ', choose ', b('Schedule for later'), ' and pick the date and time, or choose ', b('Publish now'), '.'],
            ['Under ', b('Cover'), ', leave it automatic, pick a frame, or upload an image. TikTok chooses its cover in the TikTok app.'],
            ['Under ', b('Publish to'), ', turn off every account this video is not for. They all start switched on.'],
            ['Click ', b('Schedule to'), ' your accounts at the bottom.'],
          ),
          see('your post on the ', h('a', { href: '#/schedule' }, 'Schedule page'), ', with a line for each account.'),
          note(b('Which videos fit: '), 'MP4 or MOV, vertical (9:16), 3 to 90 seconds fits every platform. If a video doesn\'t fit one, that account switches off by itself and says why. The others still work.'),
          note(b('A different caption for one account: '), 'open the custom caption line under that account in Publish to.'),
          note(b('Not finished yet? '), 'What you filled in is still there after you reload the page. It is gone once you close the tab or log out, and a video you never schedule is removed after about a day.'),
        ],
      },
      {
        title: 'Read the Schedule page',
        intro: 'Each account in a post has its own status, so one can fail while the others go out. Anything that needs you also appears under Needs attention at the top.',
        body: [
          note(b('On a phone: '), 'each post shows its statuses in one line, such as "3 Queued". Tap that line to see the accounts and the buttons.'),
          h('dl', { class: 'keys' }, statuses.flatMap(([name, text]) => [h('dt', {}, name), h('dd', {}, text)])),
        ],
      },
      {
        title: 'Change a post',
        intro: 'These buttons are there until a minute before the publish time, as long as no part of the post is live.',
        body: [
          h('dl', { class: 'keys' },
            h('dt', {}, 'Edit'), h('dd', {}, 'Changes the caption, the YouTube title, and the time. The window says what happens on each platform before you save.'),
            h('dt', {}, 'Add accounts'), h('dd', {}, 'Sends the same video, caption, cover, and time to more of your connected accounts.'),
            h('dt', {}, 'Cancel'), h('dd', {}, 'Beside one account, this takes only that account out of the post. Once the publish time has passed on Facebook or YouTube, delete the post there instead.')),
          note('The buttons are gone once a post is live or its time is close. To post the video again, make a new post.'),
        ],
      },
      {
        title: 'Get told when something goes wrong',
        intro: 'Airslot can send a notification when a post fails or misses its time, even while the page is closed.',
        body: [
          steps(
            ['On the phone or computer that should get them, open your ', h('a', { href: '#/profile' }, 'Profile page'), '.'],
            ['Under ', b('Notifications'), ', click ', b('Turn on'), ', then allow it when the browser asks.'],
            ['Click ', b('Send a test'), '.'],
          ),
          see('the test notification on that device.'),
          note(b('On iPhone and iPad: '), 'add Airslot to the Home Screen first, with Share, then Add to Home Screen in Safari. Turn notifications on from there.'),
          note('Each device is turned on by itself, and logging out turns it off.'),
        ],
      },
      {
        title: 'After it goes live',
        intro: null,
        body: bullets(
          `Airslot removes finished posts and their videos ${appState.retentionDays} ${appState.retentionDays === 1 ? 'day' : 'days'} after their publish time, to save storage. The date is shown on each post.`,
          'Posts that went live stay on the platforms. To change or delete one now, do it on that platform.',
          ['Your ', h('a', { href: '#/profile' }, 'Profile page'), ' shows how much storage you use.'],
        ),
      },
    ]);
  }

  // Everything an admin does for one new person, which otherwise sits across three setup guides.
  function peopleGuide() {
    return guidePage([
      note('Do this for each new person. It assumes the setup guides are finished for the platforms they will use.'),
    ], [
      {
        title: 'Send an invite',
        intro: 'Each code creates one account, then stops working.',
        body: [
          steps(
            ['Open the ', h('a', { href: '#/admin' }, 'Admin page'), ' and click ', b('Create invite code'), '.'],
            ['Click ', b('Copy link'), ' beside the code, and send the link to the person.'],
            ['Tell them to sign up, then open ', b('Guide'), ' and start at ', b('Start here'), '.'],
          ),
          see('their username under People on the Admin page once they have signed up.'),
        ],
      },
      {
        title: 'Add them as a tester on Meta',
        intro: "Until Meta's App Review is passed, nobody can sign in without a role on the Meta app. This is the one step they can't do without you.",
        body: [
          steps(
            'Ask them for the name of the Facebook account they will use.',
            ['Open your app in Meta for Developers:', pageRow('https://developers.facebook.com/apps', 'Meta for Developers')],
            ['Open ', b('App roles'), ', then ', b('Roles'), ', click ', b('Add People'), ', choose ', b('Testers'), ', and enter their Facebook account.'],
            ['They accept on Facebook, under ', b('Settings & privacy'), ', ', b('Your activity'), ', ', b('Apps and Websites'), ', then ', b('Requests'), '. Part 4 of their guide shows this.'],
          ),
          note(b('Who can be a tester: '), 'Meta allows your employees, or people who agreed to test on your behalf. Most apps can have up to 50.'),
        ],
      },
      {
        title: 'Nothing to do for YouTube',
        intro: null,
        body: note('They connect by themselves, and their guide explains the "Google hasn\'t verified this app" warning. An unverified project can have up to 100 people in its lifetime.'),
      },
      appState.tiktokApproved ? {
        title: 'Nothing to do for TikTok',
        intro: null,
        body: note('TikTok approved the app, so people connect their own accounts. Videos still arrive in their TikTok inbox as drafts.'),
      } : {
        title: 'TikTok only works for accounts you run',
        intro: 'Until TikTok approves the app, only target users can connect, and adding one means logging in to that account.',
        body: [
          bullets(
            ['If you run the account, add it as a target user. See Part 7 of the ', h('a', { href: '#/guide/setup-tiktok' }, 'Setup: TikTok guide'), '.'],
            ['If someone else runs it, don\'t ask for their password. They need the app approved, as Part 10 of that guide explains, or they can post to TikTok from TikTok itself.'],
          ),
        ],
      },
      {
        title: 'Hear about it when the server goes down',
        intro: "Airslot can't send anything while the server is off. Admins with notifications on hear about it once it is back. To hear right away, let Cloudflare tell you.",
        body: [
          steps(
            ['Open the Cloudflare dashboard:', pageRow('https://dash.cloudflare.com/', 'the Cloudflare dashboard')],
            ['Click the bell at the top right to open ', b('Notifications'), ', then click ', b('Create a notification'), '.'],
            ['Choose ', b('Availability & performance'), ', then ', b('Tunnel health alert'), '. It is near the end of the list.'],
            ['Under ', b('Cloudflare Tunnels'), ', pick the tunnel your server uses. Leave ', b('Notify on'), ' as it is to hear when the server goes down and when it is back. Click ', b('Next'), '.'],
            ['Give the alert a name and click ', b('Next'), '.'],
            ['Click ', b('Add email recipient'), ', type your email, and click ', b('Next'), '.'],
            ['Leave ', b('Silence this notification'), ' off and click ', b('Save'), '.'],
            ['To check that the email arrives, click the three dots beside the alert, then ', b('Test'), ' and ', b('Confirm'), '. If you don\'t see it, look in your spam folder.'],
          ),
          note('Cloudflare includes this alert with its Zero Trust plans, and it only covers a server behind a Cloudflare Tunnel. Its menu names change from time to time, so yours may differ slightly.'),
        ],
      },
      {
        title: 'Check their limits',
        intro: 'Each person starts with the default limits, shown on the Admin page.',
        body: [
          bullets(
            [b('Account limit: '), 'each Facebook Page, Instagram account, YouTube channel, and TikTok account counts as one. With a limit of 3, Facebook, Instagram, and YouTube fill it, and a fourth is left out. Click ', b('Account limit'), ' beside their name to raise it.'],
            [b('Storage limit: '), 'click ', b('Storage limit'), ' beside their name if they post long videos.'],
          ),
        ],
      },
    ]);
  }

  function metaGuide() {
    return guidePage([
      statusLine(['facebook', 'instagram'], appState.connect.meta),
      note("You only do this once. One Meta sign-in connects your Facebook Page and its linked Instagram account together. Menu names on Meta's sites change from time to time, so yours may differ slightly."),
      profileNote(),
      beforeYouStart(
        h('p', { class: 'part-intro' }, 'Meta only lets apps post to a Facebook Page and to a professional Instagram account linked to that Page. Most trouble comes from one of these not being ready, so this guide checks each one first.'),
        h('dl', { class: 'keys' },
          h('dt', {}, 'Facebook profile'), h('dd', {}, 'Your personal account. Airslot cannot post here.'),
          h('dt', {}, 'Facebook Page'), h('dd', {}, 'A separate page for a brand or creator, run from your profile. Airslot posts here.'),
          h('dt', {}, 'Professional Instagram account'), h('dd', {}, 'An Instagram account set to Business or Creator. Airslot cannot post to a personal one.')),
        sub3('Have these ready'),
        bullets(
          'The Facebook login you will keep using. Use this same account in every part.',
          'Your Instagram login, and the Instagram app on your phone.',
        ),
        limitNote()),
    ], [
      {
        title: 'Check your Facebook Page',
        intro: 'The Facebook account you use must run the Page itself.',
        body: [
          steps(
            ['Log in to Facebook with the account you will keep using, then open your Pages:', pageRow('https://www.facebook.com/pages/?category=your_pages', 'your Pages')],
            'Find your situation below.',
          ),
          sub3('Your Page is listed'),
          note('Nothing to do. Go to Part 2.'),
          sub3('The list is empty, and you have no Page yet'),
          steps(
            ['Open the Create a Page screen:', pageRow('https://www.facebook.com/pages/create', 'the Create a Page screen')],
            ['Type a ', b('Page name'), ' and pick a ', b('Category'), ', then click ', b('Create Page'), '.'],
            'The remaining questions can be skipped. You can fill them in later.',
          ),
          sub3('The Page exists, but another Facebook account runs it'),
          steps(
            'Ask the person who runs it to log in to Facebook and switch to the Page.',
            ['They open ', b('Settings'), ', ', b('Page setup'), ', ', b('Page access'), ', then click ', b('Add New'), '.'],
            ['They type your Facebook name, turn on ', b('Full control'), ', and confirm.'],
            'Accept the invitation from your Facebook notifications.',
          ),
          see('your Page in the list of your Pages before you go on.'),
        ],
      },
      {
        title: 'Make your Instagram account professional',
        intro: "Do this in the Instagram app on your phone. Keep your existing account. You don't need a new one.",
        body: [
          steps(
            ['Open your profile, tap the three-line menu at the top, then ', b('Account type and tools'), '.'],
            'Read the option on that screen:',
          ),
          sub3('It says Switch to professional account'),
          steps(
            'Tap it, then tap through the introduction screens.',
            'Pick any category. It can be hidden from your profile.',
            ['Choose ', b('Business'), ' or ', b('Creator'), '. Either one works with Airslot.'],
            'The app may offer to connect a Page or invite friends here. You can skip these, because Part 3 covers the link.',
          ),
          note(b('Good to know: '), 'a professional account cannot be private, so a private account becomes public when you switch.'),
          sub3('It says Switch to personal account'),
          note('Your account is already professional. ', b("Don't tap it. "), 'Go to Part 3.'),
        ],
      },
      {
        title: 'Link Instagram to your Page',
        intro: 'This is the step that is easiest to miss. Airslot finds your Instagram account through the Page it is linked to.',
        body: [
          sub3('From Facebook on a computer'),
          steps(
            'Log in with the same Facebook account, click your profile picture at the top right, and switch to your Page.',
            ['Open ', b('Settings'), ', ', b('Linked accounts'), ', then ', b('Instagram'), '.'],
            ['Click ', b('Connect account'), '. Log in to Instagram if asked, and follow the steps.'],
            see('your Instagram username shown as connected on that screen.'),
          ),
          sub3('If that menu is not there, use the Instagram app'),
          steps(
            ['Open your profile and tap ', b('Edit profile'), '.'],
            ['Under the public business information, tap ', b('Page'), '.'],
            [b('Connect'), ' your existing Page, and log in to Facebook if asked.'],
          ),
          ifSee('the Instagram account is already linked to another Page', 'use that Page in Airslot, or disconnect it there first. Each Instagram account links to one Page.'),
        ],
      },
      !isAdmin && {
        title: 'Accept your tester invitation',
        intro: "Meta only lets people with a role on Airslot's Meta app sign in until the app has passed Meta's review. Ask your admin whether this has happened. If it has, skip this part.",
        body: steps(
          'Send your admin the name of your Facebook account, and ask them to add you as a tester.',
          ['Log in to Facebook with that account, open ', b('Settings & privacy'), ', ', b('Your activity'), ', ', b('Apps and Websites'), ', then ', b('Requests'), ', and click ', b('Accept'), '. Menu names change from time to time.'],
        ),
      },
      {
        title: 'Connect',
        intro: 'Meta shows several screens. Go through them slowly, because the choices on the first two decide what Airslot can reach.',
        body: [
          h('p', { class: 'part-action' }, connectAction(appState.connect.meta, '/auth/meta/start', 'Connect with Meta', 'setup-meta')),
          steps(
            ['Click the button above. Log in to Facebook if asked, and check that the name on screen is the account that runs your Page.',
              ifSee('Edit previous settings', 'click it, so you can choose your Page and Instagram account again.')],
            ['On the Pages screen, choose ', b('Opt in to current Pages only'), ', tick your Page, and click ', b('Continue'), '.',
              dont(`choose "Opt in to all current and future Pages". That screen moves on even when you have no Page, and Airslot then finds nothing.`),
              ifSee('"You don\'t have any Pages"', 'close the window and go back to Part 1.')],
            ['On the Instagram screen, choose ', b('Opt in to current Instagram accounts only'), ', tick your account, and click ', b('Continue'), '.',
              dont('click "Create Instagram account". You don\'t need a new account.'),
              ifSee('"You don\'t have any Instagram accounts"', 'close the window, go back to Parts 2 and 3, then connect again.')],
            ['Leave every permission on. Airslot needs all of them, and posting can fail if one is off.'],
            ['Click ', b('Save'), ', then ', b('Got it'), '.'],
          ),
          see('the message "Connected 1 Facebook Page, 1 Instagram account" in the corner, and both listed on the ', h('a', { href: '#/accounts' }, 'Accounts page'), '.'),
          ifSee('"Meta returned no Facebook Page"', 'connect again and make sure your Page is ticked in the list.'),
          ifSee('"no Instagram account linked to them"', 'the Page connected, but Instagram did not. Go back to Parts 2 and 3, then connect again.'),
        ],
      },
      {
        title: 'Check it with a test post',
        intro: 'Do this once, with a video you are happy to publish.',
        body: [
          steps(
            ['Open ', h('a', { href: '#/new' }, 'New post'), ', add a vertical video, and set the publish time at least 20 minutes ahead.'],
            'Turn on your Facebook and Instagram accounts, then schedule it.',
            ['Watch the status on the ', h('a', { href: '#/schedule' }, 'Schedule page'), '. Instagram stays on ', b('Queued'), ' until 15 minutes before the publish time, which is normal.'],
          ),
          see(b('Published'), ' on both after the publish time. The ', b('Open'), ' button takes you to each post.'),
          note('Then open both posts from a logged-out browser or another account, to check that other people can see them.'),
        ],
      },
      {
        title: 'Add another account',
        intro: 'One Airslot login can hold accounts from different Facebook logins, for example a second email with its own Page and Instagram. Your first accounts stay connected.',
        body: [
          limitNote(),
          steps(
            'Make sure the other Facebook login runs a Page, with a professional Instagram account linked to it. Parts 1 to 3 cover this.',
            [isAdmin
              ? 'Add that Facebook login as a tester on the Meta app, as the Setup: Meta guide shows, and accept the invitation from that login.'
              : 'Ask your admin to add that Facebook login as a tester, then accept the invitation from that login, as Part 4 shows. Skip this if Airslot has passed Meta\'s review.'],
            ['On the ', h('a', { href: '#/accounts' }, 'Accounts page'), ', under Facebook and Instagram, click ', b('Use another browser profile'), '. The link is copied for you.'],
            'Paste it into the browser profile where the other Facebook login is logged in.',
            ['Check the Airslot username on the page that opens, and click ', b('Continue'), '.', dont('continue if the link came from someone else. Whoever holds that username could post to your account.')],
            ['Choose ', b('Opt in to current Pages only'), ' and ', b('Opt in to current Instagram accounts only'), ', tick the accounts, and click ', b('Save'), '.'],
          ),
          see('a page saying Connected in that profile. The Accounts page in your first profile updates by itself, and your first accounts stay connected.'),
          note(b('Only one browser profile? '), 'Log out of Facebook there, then click ', b('Add another account'), ' and log in with the other Facebook login. Meta connects whichever account is logged in.'),
          note(b('When scheduling: '), 'every connected account starts switched on in New post, so turn off the ones this video is not for.'),
        ],
      },
    ]);
  }

  function youtubeGuide() {
    return guidePage([
      statusLine(['youtube'], appState.connect.google),
      note("You only do this once. Menu names on Google's sites change from time to time, so yours may differ slightly."),
      profileNote(),
      beforeYouStart(
        h('p', { class: 'part-intro' }, 'Airslot posts to one YouTube channel for each sign-in. A vertical or square video up to 3 minutes becomes a Short on its own.'),
        sub3('Have this ready'),
        bullets('The Google account that owns your channel. If you have several Google accounts, use the same one in every part.'),
        limitNote()),
    ], [
      {
        title: 'Check your YouTube channel',
        intro: 'A Google account does not have a channel until you make one, and Airslot needs a channel to post to.',
        body: [
          steps(
            ['Open YouTube and log in with the Google account you will use:', pageRow('https://www.youtube.com', 'YouTube')],
            'Click your profile picture at the top right.',
            ['If the menu shows ', b('View your channel'), ', you already have one. Go to Part 2.'],
            ['If it shows ', b('Create a channel'), ', click it, fill in the name and handle, then click ', b('Create channel'), '.'],
          ),
          note('An empty channel is fine. Airslot does not need subscribers or older videos, and you can change the name and picture later.'),
        ],
      },
      {
        title: 'Connect',
        intro: 'Google shows a few screens, and one of them looks like a warning.',
        body: [
          h('p', { class: 'part-action' }, connectAction(appState.connect.google, '/auth/google/start', 'Connect a YouTube channel', 'setup-google')),
          steps(
            ['Click the button above and choose the Google account that owns the channel. If it is not listed, click ', b('Use another account'), '.'],
            [ifSee('"Google hasn\'t verified this app"', 'click ', b('Advanced'), ' at the bottom left, then ', b('Go to Airslot'), '. Google shows this until it has verified Airslot, and it may label the link "unsafe".')],
            ['On the access screen, tick every box for YouTube if there are boxes, then click ', b('Continue'), '. Airslot needs this access to upload, schedule, and cancel your videos.'],
            'Google sends you back to Airslot.',
          ),
          see('the message "Connected YouTube channel" with your channel name, and the channel on the ', h('a', { href: '#/accounts' }, 'Accounts page'), '.'),
          ifSee('"This Google account doesn\'t have a YouTube channel yet"', 'you chose an account with no channel. Go back to Part 1, or connect again with the right account.'),
          ifSee('"Access blocked" from Google', 'stop and tell your admin. The Google project has to be published first.'),
        ],
      },
      {
        title: 'Check it with a test post',
        intro: 'Do this once, with a video you are happy to publish.',
        body: [
          steps(
            ['Open ', h('a', { href: '#/new' }, 'New post'), ', add a vertical video, and set the publish time at least 20 minutes ahead.'],
            'Turn on your YouTube channel and check the title, which comes from the first line of the caption.',
            'Schedule it.',
            ['Open YouTube Studio, then ', b('Content'), ':', pageRow('https://studio.youtube.com', 'YouTube Studio')],
          ),
          see('the video listed as private with your publish date. YouTube makes it public at that time, and the Schedule page then shows ', b('Published'), '.'),
        ],
      },
      {
        title: 'Add another account',
        intro: 'One Airslot login can hold channels from different Google accounts. Your first channel stays connected.',
        body: [
          limitNote(),
          steps(
            'Make sure the other Google account has its own channel. Part 1 covers this.',
            ['If both Google accounts are logged in to this browser profile, click ', b('Add another channel'), ' on the ', h('a', { href: '#/accounts' }, 'Accounts page'), ' and choose the other one.'],
            ['If it is in another browser profile, click ', b('Use another browser profile'), ' instead. The link is copied for you. Paste it there, check the Airslot username, and click ', b('Continue'), '.',
              dont('continue if the link came from someone else. Whoever holds that username could post to your channel.')],
            'Go through the same screens as in Part 2.',
          ),
          see('the new channel on the Accounts page, along with your first one.'),
          note(b('When scheduling: '), 'every connected account starts switched on in New post, so turn off the ones this video is not for.'),
        ],
      },
    ]);
  }

  function tiktokGuide() {
    return guidePage([
      statusLine(['tiktok'], appState.connect.tiktok),
      note("TikTok works differently from the others. It doesn't let apps like Airslot post for you, so Airslot sends the video to your TikTok inbox at the publish time, and you post it from the TikTok app. Menu names on TikTok change from time to time, so yours may differ slightly."),
      appState.tiktokApproved ? null : isAdmin
        ? note(b('Only accounts added as target users can connect. '), 'That lasts until TikTok approves the app, which it may refuse. See Part 7 of the ', h('a', { href: '#/guide/setup-tiktok' }, 'Setup: TikTok guide'), '.')
        : note(b('Ask your admin before you start. '), "Until TikTok approves Airslot, only accounts added on Airslot's TikTok app can connect, and adding one means logging in to it on the admin's page. So it usually only works for accounts your admin runs. Don't share your TikTok password. If yours can't be added, post to TikTok from TikTok itself, and use Airslot for the other platforms."),
      profileNote(),
      beforeYouStart(
        sub3('Have this ready'),
        bullets(
          'The TikTok account you want to post to, logged in on the TikTok app on your phone.',
          'The same account logged in on tiktok.com in this browser profile, or in the profile you will paste a link into.',
        ),
        limitNote()),
    ], [
      {
        title: 'Connect',
        intro: 'TikTok asks you to log in and allow Airslot to send videos.',
        body: [
          h('p', { class: 'part-action' }, connectAction(appState.connect.tiktok, '/auth/tiktok/start', 'Connect TikTok', 'setup-tiktok')),
          steps(
            'Click the button above. TikTok opens its own page.',
            'Log in if it asks, and check the account name it shows is the one you want.',
            ['Allow every permission it lists, then click ', b('Continue'), ' or ', b('Authorize'), '. Airslot needs to read your account name and send videos to your inbox.'],
            'TikTok sends you back to Airslot.',
          ),
          see('the message "Connected TikTok account" with your name, and the account on the ', h('a', { href: '#/accounts' }, 'Accounts page'), '.'),
          ifSee('"permission to send videos"', 'a permission was left off. Connect again and allow all of them.'),
          ifSee('an error from TikTok before you can log in', appState.tiktokApproved ? 'close the TikTok window and connect again. If it keeps happening, tell your admin.' : isAdmin ? 'this account is probably not a target user yet. See Part 7 of the Setup: TikTok guide.' : "this account probably isn't added on Airslot's TikTok app. Tell your admin which account you tried."),
        ],
      },
      {
        title: 'Post a draft',
        intro: 'The publish time is when the video reaches your TikTok inbox. It goes live when you post it.',
        body: [
          steps(
            ['Open ', h('a', { href: '#/new' }, 'New post'), ', add your video, and turn on your TikTok account.'],
            "Write the caption. TikTok doesn't take a caption from apps, so you will paste it in the TikTok app.",
            'Schedule it, or choose Publish now.',
            ['At the publish time, the Schedule page shows ', b('In inbox'), ' for TikTok within a minute or two.'],
            ['Click ', b('Copy caption'), ' beside it. To have it on your phone, open Airslot on the phone and copy it there.'],
            ['In the TikTok app, open the ', b('Inbox'), ' tab at the bottom. The notification for the video is there.',
              dont("look for it under Drafts on your profile or in TikTok Studio on the web. It isn't there until you open the notification.")],
            'Tap the notification. The video opens in the TikTok editor.',
            'Paste the caption, choose the cover, sound, and who can watch it, then post it.',
          ),
          see(b('Published'), ' on the Schedule page within about 10 minutes of posting. Posted as Everyone, it is public like any other TikTok video.'),
          note(b('Limits: '), 'TikTok allows at most 5 videos waiting in your inbox in 24 hours, so post the ones there before sending more. One not posted within 3 days shows Failed in Airslot, and Retry sends it again.'),
          note(b("The cover you chose in Airslot doesn't go to TikTok. "), 'Choose it again in the TikTok editor.'),
        ],
      },
      {
        title: 'Add another account',
        intro: 'One Airslot login can hold several TikTok accounts.',
        body: [
          limitNote(),
          steps(
            'Log in to the other TikTok account on tiktok.com, in this browser profile or another one.',
            ['If it is this profile, click ', b('Add another account'), ' in the TikTok part of the ', h('a', { href: '#/accounts' }, 'Accounts page'), '.'],
            ['If it is another profile, click ', b('Use another browser profile'), ' instead. Paste the link there, check the Airslot username, and click ', b('Continue'), '.',
              dont('continue if the link came from someone else.')],
          ),
          see('both TikTok accounts on the Accounts page. Each video goes to the inbox of the account you turned on, so that account has to be logged in on the TikTok app to post it.'),
        ],
      },
    ]);
  }

  function setupTikTokGuide() {
    const site = appState.siteHost;
    const base = new URL(appState.baseUrl);
    return guidePage([
      note("Only an admin does this, once. It creates the TikTok app that everyone on this server connects through. Menu names on TikTok change from time to time, so yours may differ slightly."),
      note(b('Everything happens in the sandbox. '), "TikTok won't save the Production side of the app until it has a demo video for its review, and that video has to be recorded with the sandbox. Part 10 covers Production."),
      beforeYouStart(
        sub3('Have these ready'),
        bullets(
          'The TikTok account you will post to. Use it to log in to TikTok for Developers too.',
          site
            ? ['The Airslot icon. Save it from ', h('a', { href: `https://${site}/icon.png`, target: '_blank', rel: 'noopener' }, `https://${site}/icon.png`), '. TikTok checks that the app icon matches the one on your website.']
            : 'The Airslot icon, which the public pages show once they are switched on. TikTok checks that the app icon matches the one on your website.',
          'Access to the DNS of your domain on Cloudflare, to prove you own it.',
          'Access to the server, to save the keys.',
        )),
    ], [
      {
        title: 'Create an organization',
        intro: 'TikTok keeps apps inside an organization.',
        body: [
          steps(
            ['Open TikTok for Developers and log in:', pageRow('https://developers.tiktok.com', 'TikTok for Developers')],
            ['On ', b('My organizations'), ', click ', b('Create an organization'), '.'],
            ['Type a name and click ', b('Create'), '.'],
          ),
          note(b("The name can't be changed later. "), 'Pick one that still fits if you make other apps, such as your brand.'),
          see('the organization page, with ', b('Role: Owner'), ' and "No apps yet".'),
        ],
      },
      {
        title: 'Create the app',
        intro: null,
        body: [
          steps(
            ['Click ', b('Create app'), '.'],
            ['Under ', b('App name'), ', type ', b('Airslot'), '. People see this name when they connect.'],
            ['Under ', b('App type'), ', choose ', b('Other'), ' (Login with TikTok, Share Kit, Content Posting API).', dont("leave it on Mini game, which is chosen at first. The type can't be changed later.")],
            ['Click ', b('Create app'), '.'],
          ),
          see('the app page, with ', b('Production'), ' and ', b('Sandbox'), ' at the top left and ', b('URL properties'), ' at the top right.'),
          dont('fill in or submit the Production page yet. It refuses to save without a demo video.'),
        ],
      },
      {
        title: 'Verify your domain',
        intro: 'TikTok only accepts addresses it knows are yours, and it fetches each video from this server.',
        body: [
          steps(
            ['Click ', b('URL properties'), ' at the top right, then ', b('Verify properties'), '.'],
            ['Choose ', b('Domain'), ' (verification method: DNS record) and enter:', copyRow(site ?? base.hostname, 'the domain')],
            ['TikTok shows a line that starts with ', b('tiktok-developers-site-verification='), '. Click ', b('Copy'), ' and leave this window open.'],
            ['In a new tab, open Cloudflare, choose your domain, then ', b('DNS'), ', ', b('Records'), ', and ', b('Add record'), ':', pageRow('https://dash.cloudflare.com', 'Cloudflare')],
            ['Set ', b('Type'), ' to TXT, ', b('Name'), ' to @, paste the line into ', b('Content'), ', leave TTL on Auto, and click ', b('Save'), '. It doesn\'t change any other record.'],
            ['Wait a minute, go back to TikTok, and click ', b('Verify'), '. If it fails, wait a few minutes and try again.'],
          ),
          see('"Your property has been verified" with your domain. It covers its subdomains too, so ', b(base.hostname), ' is included, and the sandbox gets it as well.'),
        ],
      },
      {
        title: 'Create the sandbox',
        intro: 'A sandbox works without TikTok reviewing the app, for up to 10 of your own TikTok accounts.',
        body: [
          steps(
            ['Click ', b('Sandbox'), ' at the top left and create one, for example ', b('Airslot test'), '.'],
            ['Check the banner says ', b('You are editing'), ' your sandbox. From here on, everything goes in the sandbox.'],
          ),
          note(b('Saving here is "Apply changes", '), 'the red button at the top right, not Save.'),
        ],
      },
      {
        title: 'Fill in the app details',
        intro: 'All of this is on the sandbox page, under Basic information.',
        body: [
          h('dl', { class: 'keys' },
            h('dt', {}, 'App icon'), h('dd', {}, 'The Airslot icon. Another picture fails the review, because TikTok compares it with the icon on your website.'),
            h('dt', {}, 'App name'), h('dd', {}, 'Airslot, already filled in.'),
            h('dt', {}, 'Category'), h('dd', {}, 'Productivity, or the closest one in the list. It changes nothing in how the app works.'),
            h('dt', {}, 'Description'), h('dd', {}, copyRow('Schedule a vertical video once and send it to your TikTok inbox as a draft to post from the TikTok app.', 'the description')),
            ...(site ? [
              h('dt', {}, 'Terms of Service URL'), h('dd', {}, copyRow(`https://${site}/terms`, 'the terms address')),
              h('dt', {}, 'Privacy Policy URL'), h('dd', {}, copyRow(`https://${site}/privacy`, 'the privacy policy address')),
            ] : []),
            h('dt', {}, 'Platforms'), h('dd', {}, 'Tick Web only.'),
            h('dt', {}, 'Web/Desktop URL'), h('dd', {}, copyRow(appState.baseUrl, 'the Airslot address'), "This one is Airslot's own address, because the domain in the review video has to match it.")),
          !site && note(b('The public pages are not switched on yet. '), 'TikTok needs terms and a privacy policy anyone can open. Use the "Public home page and privacy policy" steps in README.md.'),
          steps(['Click ', b('Apply changes'), '.']),
          see('a "Saved" message at the top.'),
          ifSee('"This URL is not verified" under an address', 'Part 3 is not finished. Do that first, then type the address again.'),
        ],
      },
      {
        title: 'Add Login Kit and Content Posting',
        intro: null,
        body: [
          steps(
            ['Under ', b('Products'), ', click ', b('Add products'), '.'],
            ['Click ', b('Add'), ' on ', b('Login Kit'), ' first, then on ', b('Content Posting API'), ', which only becomes possible after Login Kit. Click ', b('Done'), '.',
              dont('add Share Kit, Webhooks, or the others. TikTok wants every product shown in the review video.')],
            ['In the Login Kit box, on the ', b('Web'), ' tab, paste this as the Redirect URI:', copyRow(`${appState.baseUrl}/auth/tiktok/callback`, 'the TikTok redirect address')],
            ['In the Content Posting API box, leave ', b('Direct Post'), ' switched off. Airslot only uses the draft upload, which is on by default.'],
            ['Click ', b('Verify'), ' under Verify domains. Your domain should already be under Verified properties. Close the window with the X.',
              dont('click the red icon beside the domain. It removes the verification.')],
            ['Check that ', b('Scopes'), ' lists ', b('user.info.basic'), ' and ', b('video.upload'), '. They appear by themselves with the products.'],
            ['Click ', b('Apply changes'), '.'],
          ),
        ],
      },
      {
        title: 'Add your TikTok account',
        intro: 'Only accounts added here can connect while the app has no approval.',
        body: [
          steps(
            ['Click ', b('Apply changes'), ' first if you changed anything, because the next step leaves the page.'],
            ['Under ', b('Sandbox settings'), ', ', b('Target Users'), ', click ', b('Add account'), ', then ', b('Continue'), '.'],
            "Log in on TikTok's page with the account you will post to, and allow it.",
          ),
          see('the TikTok username in the Target Users list. Add up to 10 accounts the same way.'),
          dont("ask anyone for their TikTok password to add them. This list is for accounts you run. Other people's accounts need Part 10."),
        ],
      },
      {
        title: 'Put the keys on the server',
        intro: "Take both from the sandbox's Credentials box at the top of its page. Click the eye icon to see them. Production has different keys, which don't work with the sandbox.",
        body: serverKeys([
          ['TIKTOK_CLIENT_KEY', ['The sandbox ', b('Client key'), '.']],
          ['TIKTOK_CLIENT_SECRET', ['The sandbox ', b('Client secret'), '. This one is secret.']],
        ]),
      },
      {
        title: 'Connect and send a test',
        intro: null,
        body: [
          steps(
            ['Follow Part 1 of the ', h('a', { href: '#/guide/tiktok' }, 'TikTok guide'), ' to connect your account.'],
            ['Open ', h('a', { href: '#/new' }, 'New post'), ', turn off every account except TikTok, choose ', b('Publish now'), ', and send it.'],
            ['Wait for ', b('In inbox'), ' on the Schedule page, then open the Inbox tab in the TikTok app and tap the notification.'],
            ['Post it with ', b('Only me'), ' if it is only a test.'],
          ),
          see(b('Published'), ' on the Schedule page about 10 minutes later.'),
          ifSee('"redirect_uri" in an error from TikTok', 'the Redirect URI in Login Kit is different. Copy it from Part 6 again.'),
          ifSee('"hasn\'t verified this server\'s address" on a post', 'the domain from Part 3 is missing from the sandbox.'),
        ],
      },
      {
        title: 'Let other people connect',
        intro: 'Accounts that are not target users can only connect after TikTok approves the Production side of the app.',
        body: [
          steps(
            'Record a screen video of the whole flow in the sandbox: connecting TikTok in Airslot, sending a video, the Schedule showing In inbox, opening it in the TikTok app, and posting it. Keep the Airslot address visible.',
            ['Click ', b('Production'), ' and fill in the same details as Part 5, the products from Part 6, and the Redirect URI.'],
            ['Under ', b('App review'), ', explain each product and scope: Login Kit with user.info.basic shows which TikTok account is connected, and Content Posting API with video.upload sends the scheduled video to that account\'s inbox as a draft.'],
            ['Upload the video (MP4 or MOV, up to 50 MB), then click ', b('Submit for review'), '.'],
          ),
          note(b('TikTok decides. '), "Its guidelines don't accept tools for posting only to your own or your team's accounts, so it may refuse. Your own accounts keep working through the sandbox either way."),
          sub3('Once it is Live'),
          steps(
            ['Copy the Client key and Client secret from ', b('Production'), '. They differ from the sandbox ones.'],
            ['Put them on the server in place of the sandbox keys, the same way as Part 8. On the same screen, add ', h('code', {}, 'yes'), ' after ', h('code', {}, 'TIKTOK_APPROVED='), ' so Airslot stops telling people only target users can connect. Then restart Airslot.'],
            ['In Airslot, open ', b('Accounts'), ' and connect each TikTok account again. Accounts connected through the sandbox stop working once the keys change.'],
          ),
          ifSee('the same TikTok account twice, the old one asking to reconnect', 'TikTok gave the account a new ID for Production. On each scheduled post, use Add accounts to add the new one and cancel the old one, then remove the old account.'),
        ],
      },
    ]);
  }

  function setupMetaGuide() {
    return guidePage([
      note("Only an admin does this, once. It creates the Meta app that everyone on this server connects through. Menu names on Meta's sites change from time to time, so yours may differ slightly."),
      beforeYouStart(
        sub3('Have these ready'),
        bullets(
          'The Facebook account that runs your Page. Use it for every part.',
          'Access to the server, to save the keys in Part 4.',
        )),
    ], [
      {
        title: 'Register as a Meta developer',
        intro: 'Skip this part if you already see your apps on the Meta for Developers site.',
        body: steps(
          ['Open Meta for Developers while logged in to the Facebook account that runs your Page:', pageRow('https://developers.facebook.com/apps', 'Meta for Developers')],
          ['Click ', b('Get Started'), ' at the top right, then ', b('Register'), ', and accept the terms.'],
          'Verify your phone number and email if asked.',
          ['If it asks about your role, choose ', b('Developer'), '. The choice does not change what you can do.'],
          [see('the ', b('Apps'), ' page.'), dont('click "Build your first Meta VR app". It has nothing to do with this.'), ifSee('a request for a card or documents', 'stop and check why. Setting up Airslot did not need either.')],
        ),
      },
      {
        title: 'Create the Meta app',
        intro: 'This app is the official permission that lets Airslot post for people.',
        body: steps(
          ['Click ', b('Create App'), '. Type ', b('Airslot'), ' as the app name, add your email, and click ', b('Next'), '.'],
          ['On the use case screen, click ', b('Others'), ' under ', b('Filter by'), ', choose ', b('Other'), ' at the very bottom, and click ', b('Next'), '.',
            note('Meta may label it "This option is going away soon". It is still the right one, because it gives access to Facebook Login for Business, which uploading from a file requires.'),
            dont('choose "Authenticate and request data from users with Facebook Login", "Create an app without a use case", "Manage messaging & content on Instagram", or "Manage everything on your Page". None of them give Airslot what it needs.')],
          ['Choose the ', b('Business'), ' type, then ', b('Next'), '.'],
          ['If asked about a ', b('Business portfolio'), ', choose not to connect one yet.'],
          ['Click ', b('Create app'), ', and type your Facebook password if asked.'],
          [see('the app dashboard, with ', b('App Mode'), ' set to ', b('Development'), ' and the ', b('App ID'), ' at the top. Leave it on Development for now.')],
        ),
      },
      {
        title: 'Set up the login',
        intro: null,
        body: steps(
          ['In the product list, find ', b('Facebook Login for Business'), ' and click ', b('Set up'), '. If a Quickstart screen opens, ignore it.'],
          ['In the left menu, open ', b('Settings'), ' under that product. Under ', b('Valid OAuth Redirect URIs'), ', paste this address and click ', b('Save changes'), ':',
            copyRow(`${appState.baseUrl}/auth/meta/callback`, 'the Meta redirect address')],
          ['In the left menu, open ', b('Configurations'), ', then ', b('Create configuration'), '. Name it ', b('Airslot'), ' and click ', b('Next'), '.'],
          ['Leave ', b('Login variation'), ' on ', b('General'), ' and click ', b('Next'), '. A note about business portfolios can be ignored.'],
          ['Under ', b('Access token'), ', choose ', b('User access token'), '. If there is an expiry choice, pick the longest or ', b('Never'), '.',
            dont('choose "System user". Airslot\'s sign-in uses a user token.')],
          ['If there is an ', b('Assets'), ' screen, tick ', b('Pages'), ' and ', b('Instagram accounts'), '.'],
          ['Under ', b('Select permissions'), ', search for and tick all five:',
            h('div', { class: 'copy-list' }, META_PERMISSIONS.map((name) => copyRow(name, name))),
            ifSee('no permissions starting with instagram_', 'add the Instagram product to the app, then make the configuration again.')],
          ['Click ', b('Create'), ', note the ', b('Configuration ID'), ' it shows, then click ', b('Got it'), '.'],
        ),
      },
      {
        title: 'Put the keys on the server',
        intro: 'You now have three values to add.',
        body: serverKeys([
          ['META_APP_ID', ['At the top of the Meta app page, next to ', b('App ID'), '.']],
          ['META_APP_SECRET', [b('App settings'), ', ', b('Basic'), ', ', b('App secret'), ', then ', b('Show'), '. Facebook may ask for your password. This one is secret.']],
          ['META_CONFIG_ID', ['The ', b('Configuration ID'), ' from Part 3.']],
        ]),
      },
      {
        title: 'Connect your own account',
        intro: null,
        body: [
          note('Follow the ', h('a', { href: '#/guide/meta' }, 'Facebook & Instagram guide'), ' from Part 1. If it connects, the keys are right.'),
          ifSee('"URL blocked"', 'the redirect address was not saved, or has a typo. Go back to Part 3.'),
          ifSee('"Meta returned no Facebook Page" after signing in', "the keys are fine, and the problem is the account's Page. See Part 1 of that guide."),
        ],
      },
      {
        title: 'Let other people connect',
        intro: "Until the app passes Meta's App Review, only people with a role on it can sign in, whether it is in Development or Live.",
        body: [
          steps(
            ['Open ', b('App roles'), ', then ', b('Roles'), ', in the left menu of the Meta app.'],
            ['Click ', b('Add People'), ', choose ', b('Testers'), ', and enter the person\'s Facebook account.'],
            ['They accept it on Facebook, under ', b('Settings & privacy'), ', ', b('Your activity'), ', ', b('Apps and Websites'), ', then ', b('Requests'), '. They do not need a developer account.'],
          ),
          note(b('Who can be a tester: '), 'Meta allows your employees, or people who agreed to test on your behalf. Most apps can have up to 50 testers.'),
        note(b('Switch the app to Live, or nobody else sees your posts. '), 'In Development, posts can only be seen by people with a role, so they look fine to you and are missing for everyone else. Look for App Mode or Application status on the app\'s dashboard. It needed no review, and posts made before the switch appeared too.'),
        note(b('To let anyone connect without a role, '), 'Meta requires App Review for the five permissions above and Business Verification.'),
        ],
      },
    ]);
  }

  function setupGoogleGuide() {
    const site = appState.siteHost;
    return guidePage([
      note("Only an admin does this, once. It creates the Google project that everyone on this server connects through. Menu names on Google's sites change from time to time, so yours may differ slightly."),
      beforeYouStart(
        sub3('Have these ready'),
        bullets(
          'The Google account that owns your channel. Use it for every part.',
          'Access to the server, to save the keys in Part 6.',
        )),
    ], [
      {
        title: 'Create a Google Cloud project',
        intro: 'This is free, and it is what lets Airslot talk to YouTube.',
        body: steps(
          ['Open Google Cloud Console and log in:', pageRow('https://console.cloud.google.com', 'Google Cloud Console')],
          ['Click the project picker at the top, then ', b('New project'), '. Name it ', b('Airslot'), ' and click ', b('Create'), '.'],
          'Open the project picker again and select Airslot. Check its name stays at the top of the page in the following steps.',
          ['Open the YouTube Data API v3 page and click ', b('Enable'), ':', pageRow('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'the YouTube Data API v3 page')],
        ),
      },
      {
        title: 'Set up the permission screen',
        intro: null,
        body: steps(
          ['Search for ', b('Google Auth Platform'), ' at the top of the page, and open it.'],
          ['Click ', b('Get started'), '. Name the app ', b('Airslot'), ', pick your email as support, and click ', b('Next'), '.'],
          ['Under ', b('Audience'), ', choose ', b('External'), ' and click ', b('Next'), '. The Internal option is only for Google Workspace. The note about starting in testing mode is normal, and Part 4 changes it.'],
          ['Add your contact email, click ', b('Next'), ', accept the policy, and click ', b('Create'), '.'],
        ),
      },
      {
        title: 'Complete the Branding page',
        intro: 'Google keeps the Publish app button off until this is filled in.',
        body: site
          ? steps(
            ['Open ', b('Branding'), ' in the left menu.'],
            ['Paste these three addresses into the matching fields:',
              h('dl', { class: 'keys' },
                h('dt', {}, 'Application home page'), h('dd', {}, copyRow(`https://${site}/`, 'the home page address')),
                h('dt', {}, 'Application privacy policy link'), h('dd', {}, copyRow(`https://${site}/privacy`, 'the privacy policy address')),
                h('dt', {}, 'Application terms of service link'), h('dd', {}, copyRow(`https://${site}/terms`, 'the terms address')))],
            ['Add ', b(site), ' under ', b('Authorized domains'), '.'],
            ['Check that ', b('Developer contact information'), ' has your email.'],
            ['Click ', b('Save'), '.', dont('upload a logo. Adding one makes Google review the app.')],
          )
          : note(b('The public pages are not switched on yet. '), 'Google needs a home page and privacy policy anyone can open. Use the "Public home page and privacy policy" steps in README.md.'),
      },
      {
        title: 'Publish the app',
        intro: "Don't skip this. While the status stays on Testing, sign-ins expire every 7 days, and YouTube posts fail until people reconnect.",
        body: [
          steps(
            ['Open ', b('Audience'), ' in the left menu.'],
            ['Find ', b('Publishing status'), ' at the top, and click ', b('Publish app'), '. Reload the page if you can\'t see it.'],
            ['In the window that opens, such as ', b('Push to production?'), ', click ', b('Confirm'), '.'],
          ),
          see(b('In production'), ' as the status.'),
          ifSee('that Publish app can\'t be clicked', 'the Branding page is still missing something. Go back to Part 3, then reload this page.'),
        ],
      },
      {
        title: 'Create the OAuth client',
        intro: null,
        body: steps(
          ['Open ', b('Clients'), ' in the left menu, then ', b('Create client'), '.'],
          ['Choose ', b('Web application'), ', and name it ', b('Airslot'), '.'],
          ['Under ', b('Authorized redirect URIs'), ', click ', b('Add URI'), ' and paste this address:',
            copyRow(`${appState.baseUrl}/auth/google/callback`, 'the Google redirect address'),
            dont('put it under Authorized JavaScript origins. Leave that part empty.')],
          ['Click ', b('Create'), ', and save the ', b('Client ID'), ' and ', b('Client Secret'), ' somewhere safe. The secret may only show once.'],
        ),
      },
      {
        title: 'Put the keys on the server',
        intro: 'You now have two values to add.',
        body: serverKeys([
          ['GOOGLE_CLIENT_ID', ['The ', b('Client ID'), ' from Part 5.']],
          ['GOOGLE_CLIENT_SECRET', ['The ', b('Client Secret'), ' from Part 5. This one is secret.']],
        ]),
      },
      {
        title: 'Connect your own channel',
        intro: null,
        body: [
          note('Follow the ', h('a', { href: '#/guide/youtube' }, 'YouTube guide'), ' from Part 1. If it connects, the keys are right.'),
          ifSee('"redirect_uri_mismatch"', 'the address in the OAuth client is different. Copy it from Part 5 again. It has to match exactly.'),
        ],
      },
      {
        title: 'Let other people connect',
        intro: 'Until Google verifies the app, it caps how many people can sign in, and everyone sees the unverified warning.',
        body: bullets(
          ['An unverified app can have up to ', b('100 users'), ' in its lifetime, and that number does not go back down.'],
          ['To remove the cap and the warning, open ', b('Verification Center'), ' in Google Auth Platform and submit the app.'],
          ['Everyone on this server shares one YouTube allowance of ', b('100 uploads a day'), '. Airslot stops new YouTube posts when it runs out. To raise it, apply through the ', link('YouTube quota form', 'https://support.google.com/youtube/contact/yt_api_form'), '.'],
        ),
      },
    ]);
  }

  function problemsGuide() {
    const fix = (seen, why, todo) => h('div', { class: 'fix' },
      h('h3', { class: 'part-sub' }, seen),
      h('p', { class: 'fix-why' }, why),
      h('p', {}, todo));
    return [
      note('Find the message you see. Most problems happen once, while connecting an account.'),
      h('section', { class: 'card part' },
        h('h2', { class: 'card-title' }, 'Connecting Facebook and Instagram'),
        fix('App not active, or the app isn\'t available to you', 'Meta only lets people with a role on the app sign in until the app has passed its review.', isAdmin ? 'Add the person as a tester. See the last part of the Setup: Meta guide.' : 'Ask your admin to add you as a tester, then accept on Facebook under Settings & privacy, Your activity, Apps and Websites, Requests.'),
        fix("You don't have any Pages", 'This Facebook account does not run a Page.', 'Create a Page, or ask whoever runs it to give you Full control. See Part 1 of the Facebook & Instagram guide.'),
        fix("You don't have any Instagram accounts, or Create Instagram account", 'The account is still personal, or is not linked to your Page.', "Don't create a new account. Follow Parts 2 and 3 of the Facebook & Instagram guide, then connect again."),
        fix('Meta returned no Facebook Page for this account', 'No Page was chosen during sign-in. This happens when "Opt in to all current and future Pages" was chosen on an account with no Page.', 'Connect again, click Edit previous settings if it appears, and choose Opt in to current Pages only. Your Page must be listed and ticked.'),
        fix('no Instagram account linked to them', 'The Page connected, but Instagram did not.', 'Link Instagram to that Page, then connect again. See Part 3 of the Facebook & Instagram guide.'),
        fix('Instagram is not in the list, though it is linked', 'It may be linked to another Page, or run by another Facebook account.', 'Open Linked accounts on your Page and check which Instagram account it shows.'),
        isAdmin && fix('URL blocked', 'The redirect address was not saved, or has a typo.', 'Paste it again under Valid OAuth Redirect URIs, then click Save changes.'),
        isAdmin && fix('No permissions starting with instagram_', 'The Instagram product may not be on the Meta app yet.', 'Add the Instagram product, then make the configuration again.')),
      h('section', { class: 'card part' },
        h('h2', { class: 'card-title' }, 'Connecting YouTube'),
        fix("Google hasn't verified this app", 'Google shows this until it has verified Airslot.', 'Click Advanced, then Go to Airslot.'),
        fix("This Google account doesn't have a YouTube channel yet", 'The account has no channel.', 'Create the channel first, or sign in with the account that owns it.'),
        fix('Access blocked', 'The Google project may still be on Testing, or may have reached its limit of 100 users.', isAdmin ? 'Open Audience in Google Auth Platform and check the status. See the Setup: Google guide.' : 'Tell your admin.'),
        isAdmin && fix("Publish app can't be clicked", 'The Branding page is not complete.', 'Fill in the home page, privacy policy, and terms links. See Part 3 of the Setup: Google guide.'),
        isAdmin && fix('redirect_uri_mismatch', 'The address in the OAuth client is different.', 'Copy the address from Part 5 of the Setup: Google guide again. It has to match exactly.'),
        isAdmin && fix('People have to reconnect every week', 'The app is still on Testing.', 'Open Audience in Google Auth Platform and click Publish app.')),
      h('section', { class: 'card part' },
        h('h2', { class: 'card-title' }, 'Connecting TikTok'),
        appState.tiktokApproved
          ? fix('TikTok shows an error while you connect', 'The TikTok sign-in was interrupted or a permission was left off.', 'Connect again and allow every permission it lists. If it keeps happening, tell your admin.')
          : fix('TikTok shows an error while you connect', 'Until TikTok approves Airslot, only accounts added on its TikTok app can connect.', isAdmin ? 'Add the account as a target user if you run it. See Part 7 of the Setup: TikTok guide.' : 'Tell your admin which account you tried. If it can\'t be added, post to TikTok from TikTok itself.')),
      h('section', { class: 'card part' },
        h('h2', { class: 'card-title' }, 'Uploading and scheduling'),
        fix("This file can't be read as a video", 'The file is damaged, or is not really a video.', 'Export it again as MP4.'),
        fix("didn't accept the cover, so it picked its own", 'The platform refused the cover, and the rest of the post went out as planned.', isAdmin
          ? 'Read the reason in the note. YouTube needs a verified channel at youtube.com/verify and may limit custom covers on Shorts. Facebook may need more permissions on the Meta app.'
          : 'Read the reason in the note. YouTube needs a verified channel at youtube.com/verify and may limit custom covers on Shorts. If it mentions permissions, tell your admin.'),
        fix('A switch turns off by itself', 'The video does not fit that platform, for example it is not 9:16, or is over 90 seconds for Facebook.', 'Read the reason under the account name. The other platforms still work.'),
        fix('YouTube title is required', 'The caption and the title are both empty.', 'Fill in the YouTube title.'),
        fix('storage left', 'Your videos have used up your space on the server. Posts already scheduled are not affected.', 'Remove finished posts from the schedule, or wait for them to be removed automatically. Posts that went live stay on the platforms. If you need more space, ask your admin.'),
        isAdmin && fix('The server is out of disk space', 'The server disk is full, whatever each person\'s limit says.', 'Remove old videos, lower some storage limits on the Admin page, or add disk space.'),
        fix("today's YouTube upload allowance", 'Everyone on this server shares one daily allowance.', 'Try YouTube again tomorrow. The other accounts still work.')),
      h('section', { class: 'card part' },
        h('h2', { class: 'card-title' }, 'After scheduling'),
        fix('Access to this account has expired', 'The permission ran out or was removed.', 'Click Reconnect beside the account on the Accounts page, while logged in to the Facebook or Google account that runs it. Then click Retry on the failed post.'),
        fix('Not ready to connect yet', 'The keys are not on the server yet, or Airslot has not restarted since.', isAdmin ? 'Finish the "Put the keys on the server" part of the setup guide, including the restart.' : 'Ask your admin to finish the setup.'),
        fix('A finished post is gone from the schedule', `Airslot removes finished posts and their videos ${appState.retentionDays} ${appState.retentionDays === 1 ? 'day' : 'days'} after their publish time, to save storage.`, 'Nothing changes on the platforms: posts that went live are still there. To post the video again, upload it again.'),
        fix('Retrying', 'A platform had a temporary problem.', 'Wait. Airslot tries a few more times, and shows Failed with the reason if it still does not work.'),
        fix("reached YouTube's daily upload limit", 'YouTube limits how many videos one channel can upload in about 24 hours. Videos uploaded in YouTube Studio count too.', 'Nothing to do. Airslot tries again every 3 hours until the publish time. If the time comes too close first, it shows Failed: click Retry the next day. A channel verified at youtube.com/verify gets a higher limit.'),
        fix('at most 5 drafts waiting in your inbox', 'TikTok limits how many videos can wait in one inbox in 24 hours.', 'Open the Inbox tab in the TikTok app and post the ones waiting there, then click Retry.'),
        fix('The connection broke off while this was being sent', 'The server or its connection stopped in the middle of sending a TikTok draft, so it may or may not have arrived.', 'Look in the Inbox tab of the TikTok app. If the draft is there, post it and click Cancel in Airslot. If not, click Retry.'),
        fix("wasn't posted from your TikTok inbox within 3 days", 'Airslot stops waiting for a TikTok draft after 3 days.', 'If its notification is still in the Inbox tab of the TikTok app, post it from there. Otherwise click Retry to send a new one.'),
        fix("Edit or Add accounts is missing on a post", 'A post can only change until a minute before its time, and only while no part of it is live.', 'Make a new post with the same video instead.'),
        fix('kept the old version, or Still set to the earlier version', 'One platform refused the change, and the others took it.', 'Read the reason in the message, then click Edit and Save changes again. The accounts that already changed stay as they are.'),
        fix('Not confirmed', 'Facebook or YouTube has the post, but Airslot lost the access it needs to check on it.', "Don't post it again, because it can still go live. Reconnect the account on the Accounts page, then click Check again."),
        fix('this may already be live', "The publish time has passed, so Airslot no longer deletes the post for you.", 'Open the platform and delete the post there.'),
        fix('Missed', 'The publish time passed more than 2 hours ago while the post could not go out.', 'Click Publish now if you still want it, or Cancel if not.'),
        fix('YouTube is still holding the video as private', 'The Google project may need an audit by YouTube.', isAdmin ? 'Apply for the YouTube audit. The video can stay private until this is sorted out.' : 'Tell your admin. The video can stay private until this is sorted out.')),
      h('section', { class: 'card part' },
        h('h2', { class: 'card-title' }, 'Your Airslot account'),
        fix('Forgot your password', 'There is no email on your account to send a reset to.', 'Ask your admin to reset it, then change it on the Profile page.'),
        fix('Your limit of ... left out', 'You have connected as many accounts as you are allowed. Each Facebook Page, Instagram account, YouTube channel, and TikTok account counts as one.', isAdmin ? 'Raise that person\'s limit on the Admin page.' : 'Disconnect an account you no longer use, or ask your admin for a higher limit.'),
        fix('That invite code is not valid', 'Each code works once, and an admin can remove one.', 'Ask your admin for a new code.'),
        fix('This account is turned off', 'An admin turned off your account.', 'Contact your admin.')),
    ];
  }

  const content = {
    start: startGuide,
    posting: postingGuide,
    people: peopleGuide,
    meta: metaGuide,
    youtube: youtubeGuide,
    tiktok: tiktokGuide,
    problems: problemsGuide,
    'setup-meta': setupMetaGuide,
    'setup-google': setupGoogleGuide,
    'setup-tiktok': setupTikTokGuide,
  }[section]();

  view.replaceChildren(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, 'Guide'),
      h('p', { class: 'page-sub' }, 'How to connect your accounts and post, step by step.')),
    h('div', { class: 'guide' },
      h('nav', { class: 'subtabs', 'aria-label': 'Guide sections' },
        Object.entries(sections).map(([key, label]) => h('a', {
          href: `#/guide/${key}`,
          'aria-current': key === section ? 'page' : null,
        }, label))),
      content),
  );
}
