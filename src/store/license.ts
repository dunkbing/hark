// The license. Everything works for a week from the first recording or file;
// after it, both are short and recordings of the microphone alone until the
// user buys one.
// Notes can be read, searched and exported whatever happens.
import { platform, signal, Storage } from "nsh";
import { notify } from "../ui/overlays";

// Hark's Polar organization. None of these are secret.
const API = "https://api.polar.sh/v1/customer-portal/license-keys";
const ORGANIZATION = "bea706fb-de18-4473-9cda-4885cad6552f";
/** What a key must be for: the organization may sell other things. */
export const BENEFIT = "c2e6c0c0-25d8-44bf-8bb1-0c08cb29c81d";
export const BUY = "https://buy.polar.sh/polar_cl_HNwJo0sOoiUDURUySf1j3gkb5rnSaxzZD9mhQ3oeCTK";

const DAY = 86_400_000;
export const TRIAL_DAYS = 7;
/** How many seconds a recording or file lasts at most once the trial is over. */
export const SHORT = 10 * 60;

interface License {
  key: string;
  /** Polar's id for this computer. */
  activation: string;
  /** When Polar last confirmed it. */
  checked: number;
}

interface Stored {
  /** When the trial began: with the first recording or file. */
  trial: number | null;
  license: License | null;
}

// shortcut: kept as plain text on the user's own disk, so it can be edited;
// sign it when that costs real sales.
const KEY = "license";
const stored = signal<Stored>({ trial: null, license: null });

function change(some: Partial<Stored>) {
  stored.set({ ...stored(), ...some });
  return Storage.setItem(KEY, JSON.stringify(stored()));
}

export const licenseKey = () => stored().license?.key ?? null;

export const daysLeft = () => Math.max(0, Math.ceil(((stored().trial ?? Date.now()) + TRIAL_DAYS * DAY - Date.now()) / DAY));

export function access(): "licensed" | "unused" | "trial" | "ended" {
  if (stored().license) return "licensed";
  if (stored().trial === null) return "unused";
  return daysLeft() ? "trial" : "ended";
}

export function startTrial() {
  if (access() === "unused") void change({ trial: Date.now() });
}

async function call(action: "activate" | "validate" | "deactivate", body: object) {
  const response = await fetch(`${API}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Polar-Version": "2026-10" },
    body: JSON.stringify({ organization_id: ORGANIZATION, ...body }),
  }).catch(() => {
    throw new Error("Polar, which keeps the licenses, could not be reached. Check your internet connection and try again.");
  });
  return { status: response.status, answer: response.status === 204 ? null : await response.json().catch(() => null) };
}

const release = (license: Pick<License, "key" | "activation">) =>
  call("deactivate", { key: license.key, activation_id: license.activation });

const failed = (status: number) => new Error(`The license could not be checked (error ${status}). Try again later.`);

export async function activate(text: string) {
  const key = text.trim();
  const { status, answer } = await call("activate", { key, label: `Hark on ${platform.os}` });
  if (status === 403 && /limit/i.test(answer?.detail ?? "")) {
    throw new Error("This license is in use on as many computers as it allows. Remove it from one of them first.");
  }
  if (status === 200 && answer?.license_key?.benefit_id !== BENEFIT) {
    await release({ key, activation: answer.id }).catch(() => undefined);
  } else if (status === 200) {
    return change({ license: { key, activation: answer.id, checked: Date.now() } });
  } else if (status !== 403 && status !== 404 && status !== 422) {
    throw failed(status);
  }
  throw new Error("This is not a valid license key for Hark. Copy it again from your receipt.");
}

/** Frees the license for another computer. */
export async function deactivate() {
  const { license } = stored();
  if (!license) return;
  const { status } = await release(license);
  // Not found: it was removed at Polar already.
  if (status !== 204 && status !== 404) throw failed(status);
  await change({ license: null });
}

export async function loadLicense() {
  const text = await Storage.getItem(KEY);
  if (text) stored.set({ ...stored(), ...(JSON.parse(text) as Partial<Stored>) });
  void check().catch(() => undefined);
}

/** Asks once a day whether the license still holds. Without an answer it does. */
async function check() {
  const { license } = stored();
  if (!license || Date.now() - license.checked < DAY) return;
  const { status, answer } = await call("validate", { key: license.key, activation_id: license.activation, benefit_id: BENEFIT });
  if (status === 200) {
    await change({ license: { ...license, checked: Date.now() } });
  } else if (status === 404 && answer?.error === "ResourceNotFound") {
    await change({ license: null });
    notify("Your license was refunded or removed from this computer. You can enter it again in Settings.");
  }
}
