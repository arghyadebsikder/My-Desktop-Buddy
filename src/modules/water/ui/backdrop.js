const $ = id => document.getElementById(id);
const ready = () => window.app.send('water:backdropReady');
window.app.on('water:start', d => {
  if (!d.image) { document.body.classList.add('noimg'); ready(); return; }
  $('shot').src = d.image;
  $('shot').decode().then(ready, ready);
});
window.app.on('water:go', d => {
  if (document.body.classList.contains('noimg')) return;
  requestAnimationFrame(() => {
    $('shot').style.filter = `blur(${d.blur}px) brightness(${1 - d.dim / 100}) saturate(1.1)`;
    $('shot').style.transform = `scale(${1 + Math.min(0.08, d.blur / 400)})`;
  });
});
window.app.on('water:end', () => {
  $('shot').style.filter = 'none';
  $('shot').style.transform = 'scale(1)';
});
document.addEventListener('contextmenu', e => e.preventDefault());
