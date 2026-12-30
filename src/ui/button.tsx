import { keymap, Text } from "nsh";
import { Button as Base, Tooltip } from "nsh/base";
import { Icon, type IconName } from "./icon";
import { type KeyName, KEYS } from "./keys";

/** The system's colours, for the icon of a button that has one of its own. */
export type Tint = "blue" | "green" | "orange" | "pink" | "purple";
const TINTS: Record<Tint, string> = { blue: "tint-blue", green: "tint-green", orange: "tint-orange", pink: "tint-pink", purple: "tint-purple" };

type Variant = "primary" | "secondary" | "ghost" | "danger";

const SHAPE =
  "h-8 flex-row items-center justify-center gap-2 rounded-(--radius) px-3 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 motion-reduce:transition-none";

const LOOK: Record<Variant, { box: string; text: string; tint: string }> = {
  primary: { box: "bg-primary hover:bg-primary/90 active:bg-primary/80", text: "text-primary-foreground", tint: "tint-primary-foreground" },
  secondary: { box: "bg-secondary hover:bg-accent active:bg-border", text: "text-secondary-foreground", tint: "tint-secondary-foreground" },
  ghost: { box: "hover:bg-hover active:bg-accent", text: "text-foreground", tint: "tint-muted-foreground" },
  danger: { box: "bg-destructive hover:bg-destructive/90 active:bg-destructive/80", text: "text-background", tint: "tint-background" },
};

export function Button(props: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  tint?: Tint;
  variant?: Variant;
  disabled?: boolean;
  class?: string;
}) {
  const look = () => LOOK[props.variant ?? "secondary"];
  return (
    <Base onPress={() => props.onPress()} disabled={props.disabled ?? false} class={`${SHAPE} ${look().box} ${props.class ?? ""}`}>
      <If when={props.icon}>{(name) => <Icon name={name()} class={props.tint ? TINTS[props.tint] : look().tint} />}</If>
      <Text class={`text-[13px] font-medium ${look().text}`} style={{ numberOfLines: 1 }}>{props.label}</Text>
    </Base>
  );
}

/** An icon alone: `label` is its tooltip and what screen readers say. */
export function IconButton(props: { icon: IconName; label: string; onPress: () => void; keys?: KeyName; disabled?: boolean; class?: string }) {
  return (
    <Base
      onPress={() => props.onPress()}
      disabled={props.disabled ?? false}
      accessibilityLabel={props.label}
      tooltip={<Hint text={props.keys ? `${props.label}  ${keymap.label(KEYS[props.keys].keys)}` : props.label} />}
      class={`size-8 items-center justify-center rounded-(--radius) transition-colors duration-150 hover:bg-hover active:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 motion-reduce:transition-none ${props.class ?? ""}`}
    >
      <Icon name={props.icon} class="tint-muted-foreground" />
    </Base>
  );
}

export function Hint(props: { text: string }) {
  return (
    <Tooltip placement="bottom" class="rounded-md bg-foreground px-2 py-1">
      <Text class="text-xs text-background">{props.text}</Text>
    </Tooltip>
  );
}
