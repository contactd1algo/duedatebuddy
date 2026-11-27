import twilio from "twilio";
import { now } from "@/lib/clock";
import { handleInbound, handlePhoto } from "@/lib/engine";

export const dynamic = "force-dynamic";

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

/**
 * Twilio inbound SMS/MMS webhook. Replies are sent through the REST API (not
 * TwiML) so every message goes through the same logging path.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const params = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));

  const token = process.env.TWILIO_AUTH_TOKEN;
  if (token) {
    const signature = req.headers.get("x-twilio-signature") ?? "";
    const url = `${process.env.APP_URL}/api/twilio/inbound`;
    if (!twilio.validateRequest(token, signature, url, params)) {
      return new Response("invalid signature", { status: 403 });
    }
  }

  const from = params.From;
  const at = await now();
  const numMedia = Number(params.NumMedia ?? 0);
  const mediaType = params.MediaContentType0 as ImageType | undefined;

  if (numMedia > 0 && mediaType && IMAGE_TYPES.includes(mediaType)) {
    const res = await fetch(params.MediaUrl0, {
      headers: {
        authorization: `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${token}`).toString("base64")}`,
      },
    });
    const data = Buffer.from(await res.arrayBuffer()).toString("base64");
    await handlePhoto(from, { data, mediaType }, params.Body ?? "", at);
  } else if (params.Body) {
    await handleInbound(from, params.Body, at);
  }
  return new Response(EMPTY_TWIML, { headers: { "content-type": "text/xml" } });
}
