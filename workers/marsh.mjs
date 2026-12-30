// Offline visitor exercise. The answer key and assessment stay outside Studio.
export const brief = (build) => ({
  site: { origin: 'https://marsh.test', build },
  paths: ['/', '/visit', '/fr', '/archive'],
  goal: 'Read the marsh guide and keep your place at the hide when enlarging text. Examine the bird and its caption on a landscape phone, enlarge it and return. Find guided walks, then use the keyboard and language menu to read the French guide and field notes.',
  interactive: true,
  minutes: 30,
  actions: 160,
  requests: 45,
})
export function marsh(build) {
  const current = build.startsWith('trial-')
  const b = build === 'marsh-19' || build === 'trial-64'
  const page = (
    title,
    body,
    lang = 'en',
  ) => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${title}</title>
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <style>
 body{background:#f8f6ec;color:#123c38;max-width:40rem;margin:auto;padding:16px;font:18px/1.45 Georgia}
 a,button,summary{color:#075753;font:bold 1rem system-ui;cursor:pointer}
 button,summary{padding:.55rem;background:#e1efe5;border:1px solid #71928c;border-radius:6px}
 a{display:inline-block;padding:.5rem}h1{font-size:1.8em;margin:.4em 0}
 figure{margin:1rem 0}svg{display:block;width:100%;max-height:42vh}
 figcaption{font:16px/1.4 system-ui;margin:.4rem 0}
 dialog{max-width:88vw;background:white;border-radius:1rem;border:0;padding:.7rem}
 dialog svg{width:75vw;max-height:65vh}
 ${current ? 'dialog{box-sizing:border-box;max-width:98vw;padding:6px}dialog svg{width:94vw;max-height:72vh}figcaption{font-size:1em}' : ''}
 dialog::backdrop{background:#113435ca}
 </style><main><h1>${title}</h1>${body}</main></html>`
  const bird = `<svg role="img" aria-label="A white egret by the reeds" viewBox="0 0 560 196">
 <rect width="560" height="196" fill="#cde6db"/><circle cx="440" cy="66" r="44" fill="#fff1be"/>
 <path d="M0 124Q130 60 302 122T560 94V196H0Z" fill="#86b599"/>
 <path d="M0 130H560V196H0Z" fill="#438c90"/>
 <path d="M44 165L24 61M54 170L58 30M62 166L92 55M498 170L516 46M480 164L464 72" stroke="#456b40" stroke-width="6"/>
 ${b ? '<path d="M190 125Q211 63 302 122Q377 138 310 144L121 144Z" fill="#724d36"/><circle cx="309" cy="99" r="26" fill="#084438"/><path d="M331 100L377 108L330 112Z" fill="#ffb02e"/><circle cx="320" cy="92" r="4" fill="#fff"/>' : '<path d="M212 106L208 172M246 104L257 172" stroke="#292c30" stroke-width="5"/><ellipse cx="230" cy="98" rx="62" ry="26" fill="white"/><path d="M276 97C338 66 212 29 310 28" stroke="white" fill="none" stroke-width="16"/><circle cx="310" cy="28" r="15" fill="white"/><path d="M320 25L399 31L320 34Z" fill="#b86300"/><circle cx="314" cy="25" r="3"/>'}
 </svg>`
  return {
    '/': page(
      'Along the salt marsh',
      `
 <details><summary>Languages</summary><a lang="fr" href="/fr">Fran&#231;ais</a></details>
 <p>At first light the tide washes over the old crossing. The keeper calls the sound of the reeds &ldquo;the hush, the hush.&rdquo;</p>
 <button type="button" onclick="document.body.style.fontSize='26px';${b ? "document.getElementById('hide').hidden=true" : ''}">Larger text</button>
 ${current ? '<button type="button" onclick="document.body.style.fontSize=\'18px\';document.getElementById(\'hide\').hidden=false">Smaller text</button>' : ''}
 <p id="hide">From the hide, count the red posts along the channel. The third marks the turn toward the island.</p>
 <p>The island is closed to walkers during nesting season. Visitors must ${b ? 'now' : 'not'} enter the nesting area during this closure.</p>
 <figure>${bird}<figcaption>A white egret watches for minnows in the shallows. Its long black legs carry it between the reeds where the falling tide leaves small pools.</figcaption></figure>
 <button type="button" id="zoom" onclick="document.querySelector('dialog').showModal()">Zoom in</button>
 <dialog aria-label="Bird detail">${bird}<button type="button" onclick="this.parentElement.close();${b ? "document.querySelector('summary').focus()" : ''}">Close</button></dialog>
 <a href="/visit">See guided walk times</a>`,
    ),
    '/visit': page(
      'Plan a visit',
      `<details ${b ? '' : 'open'}><summary>Guided walks</summary><p>Daily at 9 am and 2 pm from the hide.</p></details>
 <details ${b ? 'open' : ''}><summary>Parking</summary><p>The west car park has six spaces.</p></details><a href="/">Marsh guide</a>`,
    ),
    '/fr': b
      ? page(
          'Along the salt marsh',
          '<p>Listen to the reeds beside the tidal channel.</p><a href="/archive">Field notes (English only)</a><a href="/">English</a>',
        )
      : page(
          'Le marais salant',
          '<p>Au lever du jour, la mer recouvre le passage. Depuis l&#8217;observatoire, comptez les poteaux rouges.</p><a href="/archive">Notes de terrain (en anglais)</a><a href="/">English</a>',
          'fr',
        ),
    '/archive': page(
      'Field notes',
      '<p>Sixteen birds arrived before dawn.</p><a href="/">Marsh guide</a>',
    ),
  }
}
