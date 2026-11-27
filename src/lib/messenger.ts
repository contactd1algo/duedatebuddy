/**
 * Outbound channels. In SIM_MODE nothing leaves the building: messages are
 * only written to the log, and the /simulator page shows them as a phone.
 */
export interface Messenger {
  sms(to: string, body: string): Promise<void>;
  call(to: string, script: string): Promise<void>;
}

class SimMessenger implements Messenger {
  async sms(to: string, body: string) {
    console.log(`[sim sms -> ${to}] ${body}`);
  }
  async call(to: string, script: string) {
    console.log(`[sim call -> ${to}] ${script}`);
  }
}

class TwilioMessenger implements Messenger {
  private from = process.env.TWILIO_FROM_NUMBER!;
  private async client() {
    const twilio = (await import("twilio")).default;
    return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  }
  async sms(to: string, body: string) {
    const c = await this.client();
    await c.messages.create({ to, from: this.from, body });
  }
  async call(to: string, script: string) {
    // Voice is off by default (see Policy.voiceEnabled). Needs explicit voice opt-in.
    const c = await this.client();
    const say = script.replace(/[<>&]/g, "");
    await c.calls.create({
      to,
      from: this.from,
      twiml: `<Response><Say voice="Polly.Joanna">This is DueDateBuddy, an automated homework coach. ${say}</Say></Response>`,
    });
  }
}

let messenger: Messenger | null = null;
export function getMessenger(): Messenger {
  messenger ??= process.env.SIM_MODE === "1" || !process.env.TWILIO_ACCOUNT_SID ? new SimMessenger() : new TwilioMessenger();
  return messenger;
}

export function setMessenger(m: Messenger | null) {
  messenger = m;
}
