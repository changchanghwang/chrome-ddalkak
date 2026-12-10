chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'write-clipboard' || sender.id !== chrome.runtime.id || sender.tab) return;
  const field = document.querySelector('textarea');
  field.value = message.text;
  field.select();
  // Offscreen documents cannot take focus, which navigator.clipboard.writeText requires.
  const ok = document.execCommand('copy');
  field.value = '';
  reply({ ok });
});
