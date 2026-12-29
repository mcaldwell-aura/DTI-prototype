(() => {
  const byId = (id) => document.getElementById(id);
  if (byId('review-content').hidden) return;
  const params = new URLSearchParams(window.location.search);
  const result = params.get('result') === '1';
  const session = window.DTIRouteSession;
  const model = window.DTIMotorcycleSkill;
  const canvas = byId('examiner-signature-canvas');
  const context = canvas.getContext('2d');
  const signedBy = byId('examiner-signed-by');
  const signedAt = byId('examiner-signed-at');
  const button = byId('view-result');
  const message = byId('signature-required-message');
  const error = byId('signature-error');
  const retry = byId('retry-signature-save');
  const examinerName = [
    params.get('examinerFirstName')?.trim() || 'Morgan',
    params.get('examinerMiddleName')?.trim() || '',
    params.get('examinerLastName')?.trim() || 'Alvarez'
  ].filter(Boolean).join(' ');
  let signature = null;
  let dirty = false;
  let drawing = false;
  let edited = false;
  let imageReady = false;

  function showError(text, canRetry) {
    error.textContent = text;
    error.hidden = false;
    retry.hidden = !canRetry;
  }
  function update() {
    const complete = !!signature && imageReady && !dirty && !drawing;
    button.disabled = !complete;
    message.hidden = complete;
    message.textContent = dirty ? 'Save the examiner signature to view the result.' : 'Examiner signature is required to view the result.';
  }
  function resetCanvas() {
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    context.strokeStyle = '#202938';
    context.lineWidth = 2.5;
    context.lineCap = 'round';
    context.lineJoin = 'round';
  }
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(canvas.clientHeight * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  resetCanvas();

  let stored;
  try {
    stored = model.readInstance(session).examinerSignature || null;
    if (stored && (typeof stored.signature !== 'string' || !stored.signature.startsWith('data:image/png;base64,') ||
        typeof stored.signedBy !== 'string' || !stored.signedBy.trim() || typeof stored.timestamp !== 'string' || !stored.timestamp)) {
      throw new Error('Invalid examiner signature.');
    }
  } catch (exception) {
    showError('Unable to load the examiner signature. Please reload and try again.', false);
    if (result) {
      byId('review-content').hidden = true;
      byId('load-error').textContent = 'Unable to load the examiner signature for the result.';
      byId('load-error').hidden = false;
    }
    return;
  }
  if (result) {
    byId('review-actions').hidden = true;
    byId('examiner-signature-actions').hidden = true;
    byId('examiner-signature-pad').classList.add('read-only');
    canvas.setAttribute('aria-label', 'Examiner signature, read-only');
    if (!stored) {
      byId('review-content').hidden = true;
      byId('load-error').textContent = 'An examiner signature is required before viewing the result.';
      byId('load-error').hidden = false;
      return;
    }
  }
  if (stored) {
    const image = new Image();
    image.onload = () => {
      if (edited) return;
      context.drawImage(image, 0, 0, canvas.clientWidth, canvas.clientHeight);
      signature = stored;
      imageReady = true;
      signedBy.textContent = 'Signed by ' + stored.signedBy;
      signedAt.textContent = stored.timestamp;
      update();
    };
    image.onerror = () => {
      if (result) {
        byId('review-content').hidden = true;
        byId('load-error').textContent = 'Unable to display the examiner signature for the result.';
        byId('load-error').hidden = false;
      } else {
        showError('Unable to restore the examiner signature. Please sign again.', false);
      }
    };
    image.src = stored.signature;
  }

  function persist() {
    try {
      const instance = model.readInstance(session);
      if (signature) instance.examinerSignature = signature;
      else delete instance.examinerSignature;
      window.sessionStorage.setItem(session.instanceKey, JSON.stringify(instance));
      dirty = false;
      error.hidden = true;
      retry.hidden = true;
      update();
      return true;
    } catch (exception) {
      showError('An error occurred while saving the signature, please try again.', true);
      update();
      return false;
    }
  }
  function timestamp(date) {
    const pad = (value) => String(value).padStart(2, '0');
    const hours = date.getHours();
    return pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + '/' + date.getFullYear() + ' ' +
      pad(hours % 12 || 12) + ':' + pad(date.getMinutes()) + ' ' + (hours >= 12 ? 'PM' : 'AM');
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * canvas.clientWidth / rect.width,
      y: (event.clientY - rect.top) * canvas.clientHeight / rect.height };
  }
  if (!result) {
    canvas.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      edited = true;
      drawing = true;
      canvas.setPointerCapture(event.pointerId);
      const position = point(event);
      context.beginPath();
      context.moveTo(position.x, position.y);
      context.lineTo(position.x + 0.1, position.y + 0.1);
      context.stroke();
      update();
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!drawing) return;
      const position = point(event);
      context.lineTo(position.x, position.y);
      context.stroke();
    });
    const finish = () => {
      if (!drawing) return;
      drawing = false;
      try {
        signature = { signature: canvas.toDataURL('image/png'), signedBy: examinerName, timestamp: timestamp(new Date()) };
      } catch (exception) {
        signature = null;
        imageReady = false;
        showError('Unable to capture the examiner signature. Please sign again.', false);
        update();
        return;
      }
      imageReady = true;
      dirty = true;
      signedBy.textContent = 'Signed by ' + signature.signedBy;
      signedAt.textContent = signature.timestamp;
      persist();
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    byId('clear-examiner-signature').addEventListener('click', () => {
      edited = true;
      drawing = false;
      signature = null;
      imageReady = false;
      dirty = true;
      resetCanvas();
      signedBy.textContent = 'Signed by';
      signedAt.textContent = '';
      persist();
      canvas.focus();
    });
    retry.addEventListener('click', persist);
    button.addEventListener('click', () => {
      if (button.disabled || window.DTIMotorcycleReview?.ready() === false) return;
      const query = new URLSearchParams(window.location.search);
      query.set('result', '1');
      window.location.assign('07-motorcycle-review.html?' + query.toString());
    });
  }
  update();
})();
