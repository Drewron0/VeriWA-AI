import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { DATA_DIR } from "../data/catalogs.js";

export interface Transcript { text: string; quality: number; seconds: number }
export type Transcribe = (audio: Buffer, signal?: AbortSignal) => Promise<Transcript | null>;

function launch() {
  const root = path.dirname(DATA_DIR);
  const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return spawn(python, ["-I", "-u", path.join(root, "local/speech.py")], {
    windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
      TMP: process.env.TMP, HF_HUB_OFFLINE: "1", OPENBLAS_NUM_THREADS: "1" }
  });
}

// Single-flight. An interrupted request retires its worker so late replies
// cannot be delivered to a different user.
export class LocalSpeech {
  private child?: ReturnType<typeof launch> | undefined;
  private pending?: ((line: string) => void) | undefined;

  dispose() {
    const child = this.child;
    this.child = undefined;
    child?.kill();
    this.pending?.("");
  }

  private receive(signal?: AbortSignal) {
    return new Promise<string>(resolve => {
      const stop = () => this.dispose();
      const timer = setTimeout(stop, 15000);
      this.pending = line => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        this.pending = undefined;
        resolve(line);
      };
      signal?.addEventListener("abort", stop, { once: true });
    });
  }

  async warmup(signal?: AbortSignal) {
    if (signal?.aborted || this.pending) return false;
    if (this.child) return true;
    const child = this.child = launch();
    const stop = () => { if (this.child === child) this.dispose(); };
    child.on("error", stop).once("exit", stop);
    child.stdin.on("error", stop);
    createInterface({ input: child.stdout }).on("error", stop).on("line", line => {
      if (this.child === child) this.pending?.(line);
    });
    if (await this.receive(signal) === "ready") return true;
    stop();
    return false;
  }

  transcribe: Transcribe = async (audio, signal) => {
    if (audio.length > 1048576 || audio.toString("ascii", 0, 4) !== "OggS" ||
        !audio.subarray(0, 128).includes("OpusHead")) return null;
    try {
      if (!await this.warmup(signal) || !this.child || this.pending || signal?.aborted) return null;
      const reply = this.receive(signal);
      this.child.stdin.write(audio.toString("base64") + "\n");
      return JSON.parse(await reply);
    } catch { return null; }
  };
}
