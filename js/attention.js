// Counts how long the app is used, as anonymous daily totals (see atencao.js).
// Making a zine runs from the first text typed, or from a species list arriving,
// until the PDF is ready or the person stops for a minute. The rest is browsing.

(() => {
  if (!window.Atencao) return;
  const $ = (id) => document.getElementById(id);
  const IDLE = 60;
  let making = false;
  let pdf = $('download').href;

  document.addEventListener('input', (ev) => {
    if (ev.target.closest('#api-form, #edit-form')) making = true;
  });
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('button.cand')) making = true; // another photo: the PDF is made again
  });

  Atencao.start({
    site: 'ZINEBICIPA',
    hosts: ['abiru.to'],
    idle: { MAKEZINE: IDLE },
    activity(still) {
      if ($('fetch-btn').disabled || $('render-btn').disabled) making = true;
      else {
        if ($('download').href !== pdf || still > IDLE) making = false;
        pdf = $('download').href;
      }
      return making ? 'MAKEZINE' : 'BROWSE';
    },
  });
})();
