/** Identity + server.properties cards. Shared by the wizard (step 3) and the Game Settings tab. */
import { open } from "@tauri-apps/plugin-dialog";
import { MemoryStick, Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Props } from "../lib/api";
import { settingsFor, type Field } from "../lib/settings";
import MotdEditor from "./MotdEditor";
import { Button, Toggle, toastError } from "./ui";

export interface SettingsValue {
  name: string;
  ramMb: number;
  props: Props;
  /** data: URL shown in the preview */
  icon: string | null;
  /** path of a newly picked image, if any */
  iconSource: string | null;
}

function Control({ field, value, onChange }: { field: Field; value: string; onChange: (v: string) => void }) {
  switch (field.type) {
    case "toggle":
      return <Toggle label={field.label} on={(value === "true") !== !!field.invert} onChange={(on) => onChange(String(on !== !!field.invert))} />;
    case "select": {
      const known = field.options!.some(([v]) => v === value);
      return (
        <select aria-label={field.label} className="field !w-40" value={value} onChange={(e) => onChange(e.target.value)}>
          {!known && <option value={value}>{value}</option>}
          {field.options!.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      );
    }
    case "number": {
      const clamp = (n: number) => String(Math.min(field.max!, Math.max(field.min!, n)));
      return (
        <div className="flex shrink-0 items-center">
          <button type="button" aria-label={`Decrease ${field.label}`} className="h-9 w-8 rounded-l-lg border border-line bg-raised active:bg-line" onClick={() => onChange(clamp(Number(value) - 1))}>
            <Minus className="mx-auto h-4 w-4" />
          </button>
          <input aria-label={field.label} inputMode="numeric" className="field !w-24 !rounded-none text-center font-mono" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d-]/g, ""))} onBlur={() => onChange(clamp(Number(value) || Number(field.def)))} />
          <button type="button" aria-label={`Increase ${field.label}`} className="h-9 w-8 rounded-r-lg border border-line bg-raised active:bg-line" onClick={() => onChange(clamp(Number(value) + 1))}>
            <Plus className="mx-auto h-4 w-4" />
          </button>
        </div>
      );
    }
    default:
      return <input aria-label={field.label} className="field !w-56" value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}

const PRESETS_GB = [2, 4, 6, 8, 12, 16, 24, 32];

function RamPicker({ value, max, onChange }: { value: number; max: number; onChange: (mb: number) => void }) {
  const gb = Math.min(value, max) / 1024;
  const [typed, setTyped] = useState(String(gb));
  useEffect(() => {
    setTyped(String(gb));
  }, [gb]);
  const commit = () => {
    const wanted = Math.round((Number(typed.replace(",", ".")) || gb) * 2) * 512;
    const next = Math.min(max, Math.max(1024, wanted));
    setTyped(String(next / 1024));
    onChange(next);
  };

  return (
    <section data-tour="ram" className="glass p-5">
      <h3 className="flex items-center gap-2 text-base">
        <MemoryStick className="h-5 w-5 text-emerald" /> Server RAM
      </h3>
      <p className="text-xs text-muted">How much memory this server can use. The limit on this PC is {max / 1024} GB, which leaves enough for Windows.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {PRESETS_GB.filter((p) => p * 1024 <= max).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={gb === p}
            onClick={() => onChange(p * 1024)}
            className={`rounded-lg border px-4 py-2 font-mono transition active:scale-95 ${gb === p ? "border-emerald bg-emerald/15 text-emerald" : "border-line bg-raised hover:border-muted"}`}
          >
            {p} GB
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 font-semibold">
          Custom
          <input
            aria-label="RAM in GB"
            inputMode="decimal"
            className="field !w-20 text-center font-mono"
            value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/[^\d.,]/g, ""))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
          GB
        </label>
      </div>
      <input aria-label="RAM slider" type="range" className="mt-3 w-full accent-emerald" min={1024} max={max} step={512} value={Math.min(value, max)} onChange={(e) => onChange(Number(e.target.value))} />
    </section>
  );
}

export default function SettingsForm({
  value,
  onChange,
  mc,
  maxRam,
}: {
  value: SettingsValue;
  onChange: (v: SettingsValue) => void;
  mc: string;
  maxRam: number;
}) {
  const setProp = (key: string, v: string) => onChange({ ...value, props: { ...value.props, [key]: v } });

  const pickIcon = async () => {
    const source = await open({ filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp"] }] });
    if (typeof source !== "string") return;
    try {
      onChange({ ...value, iconSource: source, icon: await api.previewIcon(source) });
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <div className="space-y-6">
      <section className="glass grid gap-5 p-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div data-tour="name">
            <label htmlFor="server-name" className="mb-1 block font-head font-semibold">
              Server Name
            </label>
            <input id="server-name" className="field" maxLength={40} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
          </div>
          <div data-tour="icon" className="flex items-center gap-4">
            <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border border-line bg-raised text-muted">
              {value.icon ? <img src={value.icon} alt="Icon preview" className="h-16 w-16" /> : "64²"}
            </div>
            <div>
              <Button onClick={pickIcon}>Choose icon</Button>
              <p className="mt-1 text-xs text-muted">PNG, JPG or WEBP. Cropped to 64×64.</p>
            </div>
          </div>
        </div>
        <div data-tour="motd">
          <div className="mb-1 font-head font-semibold">Message of the Day</div>
          <MotdEditor name={value.name} icon={value.icon} value={value.props.motd ?? ""} onChange={(v) => setProp("motd", v)} />
        </div>
      </section>

      <RamPicker value={value.ramMb} max={maxRam} onChange={(ramMb) => onChange({ ...value, ramMb })} />

      {settingsFor(mc).map((group) => (
        <section key={group.title}>
          <h3 className="mb-2 text-base text-amethyst">{group.title}</h3>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {group.fields.map((field) => (
              <div key={field.key} data-tour={field.key} className="glass flex items-center justify-between gap-3 p-3 transition hover:border-muted/60">
                <div className="min-w-0">
                  <div className="font-semibold">{field.label}</div>
                  <div className="text-xs text-muted">{field.hint}</div>
                </div>
                <Control field={field} value={value.props[field.key] ?? field.def} onChange={(v) => setProp(field.key, v)} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
