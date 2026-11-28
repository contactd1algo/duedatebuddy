"use client";

import { useRef, useState } from "react";

/**
 * The fastest way for a parent to add homework: type or paste a list, or pick
 * a photo or screenshot (planner, whiteboard, syllabus, the Classroom to-do
 * page). Photos are downscaled on the device before upload.
 */
export default function HomeworkBox({
  studentId,
  studentName,
  action,
  aiEnabled,
}: {
  studentId: number;
  studentName: string;
  action: (form: FormData) => Promise<void>;
  aiEnabled: boolean;
}) {
  const [photo, setPhoto] = useState<{ data: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function pick(file: File) {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.82);
    setPhoto({ data: url.split(",")[1], preview: url });
  }

  return (
    <form action={action} onSubmit={() => setBusy(true)}>
      <input type="hidden" name="studentId" value={studentId} />
      {photo && <input type="hidden" name="photo" value={photo.data} />}
      <textarea
        name="text"
        rows={4}
        placeholder={"math p.112 1-20 due tmrw\nbio lab report fri\nenglish: read ch 6 by monday"}
      />
      <p className="muted" style={{ margin: "6px 0" }}>
        One per line with the due day, or paste a teacher email.
        {aiEnabled ? " Or add a photo or screenshot of the list." : ""}
      </p>
      {aiEnabled && (
        <div className="row" style={{ alignItems: "center" }}>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])}
          />
          <button type="button" className="secondary" onClick={() => fileRef.current?.click()}>
            {photo ? "Change photo" : "Add photo or screenshot"}
          </button>
          {photo && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.preview} alt="Homework photo" style={{ height: 48, borderRadius: 6 }} />
              <button type="button" className="link" onClick={() => setPhoto(null)}>Remove</button>
            </>
          )}
        </div>
      )}
      <button type="submit" style={{ marginTop: 12 }} disabled={busy}>
        {busy ? "Reading…" : `Add to ${studentName}'s plan`}
      </button>
    </form>
  );
}
