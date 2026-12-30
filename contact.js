'use strict';

(function () {
  var form = document.getElementById('contact-form');
  var status = document.getElementById('contact-status');

  if (!form || !status) return;

  // Replace these with your EmailJS credentials
  var SERVICE_ID = 'service_oqjibzr';
  var TEMPLATE_ID = 'template_cp36a1r';
  var PUBLIC_KEY = 'q9mPx_AJaWrR2D67b';

  emailjs.init({
    publicKey: PUBLIC_KEY
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();

    if (!form.reportValidity()) return;

    var button = form.querySelector('button[type="submit"]');
    var formData = new FormData(form);

    var payload = {
      from_name: formData.get('name'),
      from_email: formData.get('email'),
      subject: formData.get('subject'),
      message: formData.get('message')
    };

    button.disabled = true;
    button.textContent = 'Sending...';
    status.textContent = '';
    status.removeAttribute('data-state');

    emailjs.send(SERVICE_ID, TEMPLATE_ID, payload)
      .then(function () {
        status.textContent = 'Message sent successfully!';
        status.dataset.state = 'success';

        form.reset();
      })
      .catch(function (error) {
  console.error('EmailJS Error:', error.status, error.text);

  status.textContent =
    error.text || 'Failed to send message. Please try again.';

  status.dataset.state = 'error';
})
      .finally(function () {
        button.disabled = false;
        button.textContent = 'Send Message';
      });
  });
})();