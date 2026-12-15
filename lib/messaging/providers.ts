/**
 * Text messages over SMS and WhatsApp.
 *
 * Termii (Nigeria-first): every account has its own base URL, shown in the
 * Termii dashboard; there is no fixed host. Transactional SMS uses the `dnd`
 * channel so it reaches numbers on Do-Not-Disturb; WhatsApp uses the same
 * endpoint with channel `whatsapp` and a device name as `from`. Numbers go
 * without the leading +.
 *
 * Twilio (global): WhatsApp messages a business starts must use a
 * pre-approved template (ContentSid + ContentVariables). The template is
 * expected to have a single variable {{1}} holding the message.
 */

export type Channel = 'sms' | 'whatsapp';

export interface TextMessage {
  to: string; // E.164
  body: string;
  channel: Channel;
}

export interface TextSender {
  name: 'termii' | 'twilio';
  channels: Channel[];
  send(message: TextMessage): Promise<{ id: string }>;
}

type Fetch = typeof fetch;
type Env = Record<string, string | undefined>;

/** Two SMS segments at most: enough for a summary, kind to the budget. */
export const SMS_MAX = 306;
export const clip = (text: string, max = SMS_MAX) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

export function termiiSender(env: Env, fetcher: Fetch = fetch): TextSender {
  const base = (env.TERMII_BASE_URL || '').replace(/\/+$/, '');
  const channels: Channel[] = ['sms'];
  if (env.TERMII_WHATSAPP_DEVICE) channels.push('whatsapp');

  return {
    name: 'termii',
    channels,
    async send({ to, body, channel }) {
      if (channel === 'whatsapp' && !env.TERMII_WHATSAPP_DEVICE) throw new Error('WhatsApp is not set up for Termii.');
      const response = await fetcher(`${base}/api/sms/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: env.TERMII_API_KEY,
          to: to.replace(/^\+/, ''),
          from: channel === 'whatsapp' ? env.TERMII_WHATSAPP_DEVICE : env.TERMII_SENDER_ID,
          sms: channel === 'sms' ? clip(body) : body,
          type: 'plain',
          channel: channel === 'whatsapp' ? 'whatsapp' : 'dnd',
        }),
      });
      const result: any = await response.json().catch(() => null);
      if (!response.ok || !(result?.message_id || result?.message_id_str)) {
        throw new Error(`Termii did not send the message (${response.status}): ${result?.message || 'no detail'}`);
      }
      return { id: String(result.message_id_str || result.message_id) };
    },
  };
}

export function twilioSender(env: Env, fetcher: Fetch = fetch): TextSender {
  const user = env.TWILIO_API_KEY || env.TWILIO_ACCOUNT_SID;
  const secret = env.TWILIO_API_SECRET || env.TWILIO_AUTH_TOKEN;
  const auth = `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`;
  const channels: Channel[] = ['sms'];
  if (env.TWILIO_WHATSAPP_FROM && env.TWILIO_WHATSAPP_CONTENT_SID) channels.push('whatsapp');

  return {
    name: 'twilio',
    channels,
    async send({ to, body, channel }) {
      const form = new URLSearchParams();
      if (channel === 'whatsapp') {
        if (!env.TWILIO_WHATSAPP_FROM || !env.TWILIO_WHATSAPP_CONTENT_SID) throw new Error('WhatsApp is not set up for Twilio.');
        form.set('To', `whatsapp:${to}`);
        form.set('From', `whatsapp:${env.TWILIO_WHATSAPP_FROM}`);
        form.set('ContentSid', env.TWILIO_WHATSAPP_CONTENT_SID);
        form.set('ContentVariables', JSON.stringify({ 1: clip(body, 1000) }));
      } else {
        form.set('To', to);
        if (env.TWILIO_MESSAGING_SERVICE_SID) form.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
        else form.set('From', env.TWILIO_FROM || '');
        form.set('Body', clip(body));
      }
      const response = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const result: any = await response.json().catch(() => null);
      if (!response.ok || !result?.sid) {
        throw new Error(`Twilio did not send the message (${response.status}): ${result?.message || 'no detail'}`);
      }
      return { id: result.sid };
    },
  };
}

/** The configured sender, or null when texting is off (email and in-app still work). */
export function textSender(env: Env = process.env, fetcher: Fetch = fetch): TextSender | null {
  const choice = env.MESSAGING_PROVIDER?.trim().toLowerCase();
  if (choice === 'termii' && env.TERMII_BASE_URL && env.TERMII_API_KEY && env.TERMII_SENDER_ID) return termiiSender(env, fetcher);
  if (
    choice === 'twilio' &&
    env.TWILIO_ACCOUNT_SID &&
    (env.TWILIO_AUTH_TOKEN || (env.TWILIO_API_KEY && env.TWILIO_API_SECRET)) &&
    (env.TWILIO_FROM || env.TWILIO_MESSAGING_SERVICE_SID)
  ) {
    return twilioSender(env, fetcher);
  }
  return null;
}
