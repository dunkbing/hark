// Shows the download for the reader's system. In the head, so that no other one shows first.
const system = /Windows|Linux(?!.*Android)/.exec(navigator.userAgent)?.[0].toLowerCase();
if (system) document.documentElement.classList.add(`on-${system}`);
