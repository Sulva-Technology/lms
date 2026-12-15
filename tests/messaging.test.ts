import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { maskPhone, normalizePhone } from '@/lib/messaging/phone';
import { clip, termiiSender, textSender, twilioSender, type TextMessage, type TextSender } from '@/lib/messaging/providers';
import { ContactService } from '@/lib/services/contact.service';
import { GuardianService, MAX_GUARDIANS } from '@/lib/services/guardian.service';
import { buildGuardianDigest, weekStart } from '@/lib/guardians/digest';
import { __setEmailSenderForTests, type EmailMessage } from '@/lib/email/send';

describe('phone numbers', () => {
  it('turns the ways people type Nigerian numbers into E.164', () => {
    for (const typed of ['0803 123 4567', '08031234567', '+234 803 123 4567', '2348031234567', '(0803)-123-4567', '8031234567']) {
      expect(normalizePhone(typed)).toBe('+2348031234567');
    }
    expect(normalizePhone('0244 123 456', 'GH')).toBe('+233244123456');
  });

  it('refuses things that are not phone numbers', () => {
    for (const typed of ['', 'call me', '0803 123', '+234 803 123 45678', '12']) expect(normalizePhone(typed)).toBeNull();
    expect(maskPhone('+2348031234567')).toBe('+234803 *** 4567');
  });
});

function recorder(response: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = vi.fn(async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(response), { status });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe('Termii', () => {
  const env = { TERMII_BASE_URL: 'https://my-account.termii.com/', TERMII_API_KEY: 'k', TERMII_SENDER_ID: 'Sulva' };

  it('sends transactional SMS on the DND channel to a number without +', async () => {
    const { fetcher, calls } = recorder({ code: 'ok', message_id: '301', message: 'Successfully Sent' });
    const result = await termiiSender(env, fetcher).send({ to: '+2348031234567', body: 'Hi', channel: 'sms' });
    expect(result.id).toBe('301');
    expect(calls[0].url).toBe('https://my-account.termii.com/api/sms/send');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      api_key: 'k',
      to: '2348031234567',
      from: 'Sulva',
      sms: 'Hi',
      type: 'plain',
      channel: 'dnd',
    });
  });

  it('uses the WhatsApp device as sender, and only when one is configured', async () => {
    const { fetcher, calls } = recorder({ message_id_str: '9' });
    const withDevice = termiiSender({ ...env, TERMII_WHATSAPP_DEVICE: 'school-phone' }, fetcher);
    expect(withDevice.channels).toEqual(['sms', 'whatsapp']);
    await withDevice.send({ to: '+2348031234567', body: 'Hi', channel: 'whatsapp' });
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ channel: 'whatsapp', from: 'school-phone' });
    await expect(termiiSender(env, fetcher).send({ to: '+234', body: 'x', channel: 'whatsapp' })).rejects.toThrow(/not set up/);
  });
});

describe('Twilio', () => {
  const env = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+15550001111' };

  it('posts form fields with basic auth', async () => {
    const { fetcher, calls } = recorder({ sid: 'SM1', status: 'queued' }, 201);
    await twilioSender(env, fetcher).send({ to: '+2348031234567', body: 'Hello', channel: 'sms' });
    expect(calls[0].url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    const form = new URLSearchParams(String(calls[0].init.body));
    expect(Object.fromEntries(form)).toEqual({ To: '+2348031234567', From: '+15550001111', Body: 'Hello' });
  });

  it('sends WhatsApp only as an approved template, never free text', async () => {
    const { fetcher, calls } = recorder({ sid: 'SM2' }, 201);
    const sender = twilioSender({ ...env, TWILIO_WHATSAPP_FROM: '+14155238886', TWILIO_WHATSAPP_CONTENT_SID: 'HX1' }, fetcher);
    await sender.send({ to: '+2348031234567', body: 'Summary', channel: 'whatsapp' });
    const form = Object.fromEntries(new URLSearchParams(String(calls[0].init.body)));
    expect(form).toEqual({
      To: 'whatsapp:+2348031234567',
      From: 'whatsapp:+14155238886',
      ContentSid: 'HX1',
      ContentVariables: JSON.stringify({ 1: 'Summary' }),
    });
    expect(form).not.toHaveProperty('Body');
  });
});

describe('provider choice', () => {
  it('stays off until a provider is chosen and complete', () => {
    expect(textSender({})).toBeNull();
    expect(textSender({ MESSAGING_PROVIDER: 'termii', TERMII_API_KEY: 'k' })).toBeNull();
    expect(textSender({ MESSAGING_PROVIDER: 'termii', TERMII_BASE_URL: 'https://x', TERMII_API_KEY: 'k', TERMII_SENDER_ID: 'S' })?.name).toBe('termii');
    expect(textSender({ MESSAGING_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'A', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+1' })?.name).toBe('twilio');
    expect(clip('x'.repeat(400)).length).toBe(306);
  });
});

function fakeSender(channels: TextSender['channels'] = ['sms']) {
  const sent: TextMessage[] = [];
  const sender: TextSender = { name: 'termii', channels, send: async (message) => (sent.push(message), { id: String(sent.length) }) };
  return { sender, sent };
}

describe('phone verification', () => {
  let clock = new Date('2026-12-15T09:00:00Z');
  const now = () => clock;

  it('texts a code, and only the right code verifies the number', async () => {
    const { client, tables } = createSupabaseStub({ contact_channels: [] });
    const { sender, sent } = fakeSender();
    const service = new ContactService(client, sender, now);
    const { masked } = await service.requestCode({ userId: 'u1', phone: '0803 123 4567', schoolName: 'Unilag' });
    expect(masked).toBe('+234803 *** 4567');
    const code = sent[0].body.match(/(\d{6})/)![1];
    expect(sent[0]).toMatchObject({ to: '+2348031234567', channel: 'sms' });

    await expect(service.verifyCode('u1', code === '000000' ? '111111' : '000000')).rejects.toThrow(/not right/);
    await service.verifyCode('u1', code);
    expect(tables.contact_channels[0]).toMatchObject({ verify_code_hash: null, sms_opt_in: true });
    expect(tables.contact_channels[0].verified_at).toBeTruthy();
  });

  it('locks out after five wrong codes and expires codes after ten minutes', async () => {
    clock = new Date('2026-12-15T09:00:00Z');
    const { client } = createSupabaseStub({ contact_channels: [] });
    const { sender } = fakeSender();
    const service = new ContactService(client, sender, now);
    await service.requestCode({ userId: 'u1', phone: '08031234567', schoolName: 'S' });
    for (let attempt = 0; attempt < 5; attempt += 1) await expect(service.verifyCode('u1', 'abcdef')).rejects.toThrow(/not right/);
    await expect(service.verifyCode('u1', '123456')).rejects.toThrow(/Too many/);

    await service.requestCode({ userId: 'u1', phone: '08031234567', schoolName: 'S' });
    clock = new Date('2026-12-15T09:11:00Z');
    await expect(service.verifyCode('u1', '123456')).rejects.toThrow(/expired/);
  });

  it('texts only verified numbers that opted in, on the channel they chose', async () => {
    const { client } = createSupabaseStub({
      contact_channels: [
        { user_id: 'a', phone_e164: '+2348000000001', verified_at: '2026-01-01', sms_opt_in: true, whatsapp_opt_in: false },
        { user_id: 'b', phone_e164: '+2348000000002', verified_at: '2026-01-01', sms_opt_in: true, whatsapp_opt_in: true },
        { user_id: 'c', phone_e164: '+2348000000003', verified_at: null, sms_opt_in: true, whatsapp_opt_in: false },
        { user_id: 'd', phone_e164: '+2348000000004', verified_at: '2026-01-01', sms_opt_in: false, whatsapp_opt_in: false },
      ],
    });
    const { sender, sent } = fakeSender(['sms', 'whatsapp']);
    const service = new ContactService(client, sender, now);
    const targets = await service.textTargets(['a', 'b', 'c', 'd']);
    expect(targets.map((t) => [t.userId, t.channels[0]])).toEqual([
      ['a', 'sms'],
      ['b', 'whatsapp'],
    ]);
    expect(await service.textEach(targets, () => 'Due soon')).toBe(2);
    expect(sent.map((m) => m.channel)).toEqual(['sms', 'whatsapp']);
  });
});

describe('guardians', () => {
  const emails: EmailMessage[] = [];
  afterEach(() => {
    emails.length = 0;
    __setEmailSenderForTests(null);
  });
  const captureEmail = () => __setEmailSenderForTests({ send: async (message) => void emails.push(message) });
  const links = { rootDomain: 'sulva.app', appUrl: 'https://sulva.app' };
  const NOW = new Date('2026-12-18T15:00:00Z'); // a Friday

  function school(extra: Record<string, any[]> = {}) {
    return createSupabaseStub({
      universities: [{ id: 'u1', subdomain: 'unilag', name: 'University of Lagos' }],
      profiles: [{ id: 'stu', first_name: 'Ada', last_name: 'Obi' }],
      guardians: [],
      guardian_digests: [],
      course_enrollments: [],
      assignments: [],
      quizzes: [],
      assignment_submissions: [],
      quiz_attempts: [],
      ...extra,
    });
  }

  it('invites by email with a confirm link on the school address, and nothing else is sent', async () => {
    captureEmail();
    const { client, inserted } = school();
    await new GuardianService(client, links, () => NOW).invite({
      universityId: 'u1', studentId: 'stu', studentName: 'Ada Obi', createdBy: 'stu', name: 'Mrs Obi', email: 'Mum@Example.com', phone: '0803 123 4567',
    });
    expect(inserted.guardians[0]).toMatchObject({ status: 'pending', email: 'mum@example.com', phone_e164: '+2348031234567' });
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain(`https://unilag.sulva.app/guardian/confirm/${inserted.guardians[0].confirm_token}`);
    expect(inserted.guardians[0].confirm_token).not.toBe(inserted.guardians[0].unsubscribe_token);
  });

  it(`stops at ${MAX_GUARDIANS} guardians`, async () => {
    const existing = Array.from({ length: MAX_GUARDIANS }, (_, i) => ({ id: `g${i}`, student_id: 'stu', status: 'active' }));
    const { client } = school({ guardians: existing });
    await expect(
      new GuardianService(client, links).invite({ universityId: 'u1', studentId: 'stu', studentName: 'A', createdBy: 'stu', name: 'X', email: 'x@example.com' }),
    ).rejects.toThrow(/up to 4/);
  });

  it('confirms with the token, honours the text opt-in only when there is a phone, and unsubscribes', async () => {
    const token = 'c'.repeat(32);
    const { client, tables } = school({
      guardians: [{ id: 'g1', university_id: 'u1', student_id: 'stu', name: 'Mrs Obi', status: 'pending', phone_e164: null, confirm_token: token, unsubscribe_token: 'u'.repeat(32), profiles: { first_name: 'Ada', last_name: 'Obi' } }],
    });
    const service = new GuardianService(client, links, () => NOW);
    expect(await service.lookup('confirm', 'short')).toBeNull();
    await service.confirm(token, true);
    expect(tables.guardians[0]).toMatchObject({ status: 'active', sms_opt_in: false });
    await service.unsubscribe('u'.repeat(32));
    expect(tables.guardians[0].status).toBe('revoked');
    await expect(service.confirm(token, false)).rejects.toThrow(/no longer valid/);
  });

  it('sends one weekly summary per guardian, texting only those who opted in', async () => {
    captureEmail();
    const { client } = school({
      guardians: [
        { id: 'g1', university_id: 'u1', student_id: 'stu', name: 'Mrs Obi', email: 'mum@example.com', phone_e164: '+2348031234567', sms_opt_in: true, status: 'active', unsubscribe_token: 'tok1' },
        { id: 'g2', university_id: 'u1', student_id: 'stu', name: 'Mr Obi', email: 'dad@example.com', phone_e164: '+2348031234568', sms_opt_in: false, status: 'active', unsubscribe_token: 'tok2' },
        { id: 'g3', university_id: 'u1', student_id: 'stu', name: 'Waiting', email: 'w@example.com', status: 'pending', unsubscribe_token: 'tok3' },
      ],
    });
    const { sender, sent } = fakeSender();
    const service = new GuardianService(client, links, () => NOW);

    expect(await service.sendWeeklyDigests(sender)).toEqual({ guardians: 2, emailed: 2, texted: 1 });
    expect(emails.map((e) => e.to).sort()).toEqual(['dad@example.com', 'mum@example.com']);
    expect(emails[0].text).toContain('https://unilag.sulva.app/guardian/unsubscribe/tok');
    expect(sent).toHaveLength(1);

    expect(await service.sendWeeklyDigests(sender)).toEqual({ guardians: 0, emailed: 0, texted: 0 });
  });
});

describe('digest content', () => {
  it('leads with missing work, escapes names, and fits the SMS in two segments', () => {
    const digest = buildGuardianDigest({
      guardianName: 'Mrs <b>Obi</b>',
      studentFirstName: 'Ada',
      schoolName: 'University of Lagos',
      weekOf: '14 Dec 2026',
      missing: [{ title: 'Essay', courseCode: 'ENG101', dueAt: '2026-12-10T09:00:00Z', acceptsLate: true }],
      upcoming: [],
      grades: [{ title: 'Quiz 1', courseCode: 'MTH101', score: 8, max: 10 }],
      unsubscribeUrl: 'https://unilag.sulva.app/guardian/unsubscribe/t',
    });
    expect(digest.headline).toBe('Ada: 1 piece of work missing, 0 due this week, 1 new grade.');
    expect(digest.html).not.toContain('<b>Obi</b>');
    expect(digest.html.indexOf('Missing work')).toBeLessThan(digest.html.indexOf('Grades returned'));
    expect(digest.text).toContain('Essay');
    expect(digest.sms.length).toBeLessThanOrEqual(306);
  });

  it('groups by the Monday of the week', () => {
    expect(weekStart(new Date('2026-12-18T15:00:00Z'))).toBe('2026-12-14');
    expect(weekStart(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(weekStart(new Date('2026-12-20T23:59:00Z'))).toBe('2026-12-14');
  });
});
