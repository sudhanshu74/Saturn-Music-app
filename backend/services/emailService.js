/**
 * EMAIL SERVICE
 * Powered by Brevo REST API (Bypasses Render's firewall)
 */

function resetEmail(otp, signup = false) {
  if (!/^[0-9]{6}$/.test(otp)) throw new Error('Invalid reset code');
  return `<!doctype html><html lang="en"><head>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="dark"></head>
    <body style="margin:0;background:#0d0b14;color:#faf9ff;font-family:Arial,sans-serif">
      <table role="presentation" width="100%" bgcolor="#0d0b14" style="padding:32px 12px"><tr><td align="center">
        <table role="presentation" width="100%" bgcolor="#1c1729" style="max-width:480px;border:1px solid #39304e;border-radius:18px">
          <tr><td align="center" style="padding:32px 16px;color:#faf9ff">
            <strong style="color:#c4a7ff;font-size:20px">Saturn Music</strong>
            <h1 style="font-size:24px;margin:24px 0 12px">${signup ? 'Verify your Saturn account' : 'Reset your password'}</h1>
            <p>Enter this code in Saturn within ${signup ? '15 minutes of signup' : '10 minutes'}.</p>
            <p style="background:#302447;border-radius:12px;padding:18px 0;color:#d4baff;font:bold 30px monospace;letter-spacing:5px">${otp}</p>
            <p style="color:#c9c3d6;font-size:14px;line-height:1.6">Keep this code private. If you didn’t request ${signup ? 'this account' : 'a password reset'}, you can ignore this email.</p>
          </td></tr>
        </table>
      </td></tr></table>
    </body></html>`;
}

const sendEmail = async (toEmail, subject, textContent, htmlContent) => {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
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
        textContent, htmlContent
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

module.exports = { sendEmail, resetEmail };