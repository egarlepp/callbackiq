import { promises as fs } from "node:fs";
import path from "node:path";
import { withTempDir } from "../vault/temp";
import type { SpeechTranscriber } from "./adapter";

/** The text of a recording still being made. The audio only touches the vault's private temp folder, which is emptied straight after. */
export async function transcribeSoFar(dataDir: string, transcriber: SpeechTranscriber, audio: Buffer, ext: string): Promise<string> {
  return withTempDir(dataDir, async (workDir) => {
    const file = path.join(workDir, `so-far${ext}`);
    await fs.writeFile(file, audio, { mode: 0o600 });
    return (await transcriber.transcribe(file, workDir)).text;
  });
}
