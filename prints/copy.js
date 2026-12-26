// Copy email button. Without JavaScript the button stays hidden and the address is still shown.
(function () {
    'use strict';
    var button = document.getElementById('copy-email');
    var text = document.getElementById('email-text');
    var status = document.getElementById('copy-status');
    if (!button || !text || !status) { return; }
    var timer = null;
    function done(ok) {
        button.classList.toggle('copied', ok);
        status.textContent = ok ? 'Copied' : 'Press Ctrl or Cmd + C';
        clearTimeout(timer);
        timer = setTimeout(function () {
            button.classList.remove('copied');
            status.textContent = '';
        }, 2000);
    }
    function fallback() {
        var range = document.createRange();
        range.selectNodeContents(text);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        done(ok);
    }
    button.hidden = false;
    button.addEventListener('click', function () {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(button.dataset.email).then(function () { done(true); }, fallback);
        } else {
            fallback();
        }
    });
}());
