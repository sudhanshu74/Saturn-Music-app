/**
 * EMAIL SERVICE
 * Powered by Brevo REST API (Bypasses Render's firewall)
 */

const sendEmail = async (toEmail, subject, htmlContent) => {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        // The sender email MUST match the one verified in your Brevo account
        sender: { name: 'Saturn Music', email: process.env.EMAIL_USER }, 
        to: [{ email: toEmail }],
        subject: subject,
        htmlContent: htmlContent
      })
    });

    if (!response.ok) {
      console.error('Brevo rejected the message. HTTP', response.status);
      throw new Error('Email delivery rejected');
    }
    
    return await response.json();
  } catch {
    throw new Error('Email delivery failed');
  }
};

module.exports = { sendEmail };