import type { InputRef, JSX } from "nsh";
import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Input, Select as BaseSelect, Switch as BaseSwitch } from "nsh/base";
import { Icon, type IconName } from "./icon";

export const FIELD =
  "rounded-(--radius) border border-input bg-background text-[13px] text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus:border-ring motion-reduce:transition-none";

export function TextField(props: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  mono?: boolean;
  class?: string;
}) {
  return (
    <Input
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      placeholder={props.placeholder ?? ""}
      accessibilityLabel={props.label}
      autoCorrect={!props.mono}
      class={`h-8 px-2.5 ${FIELD} ${props.mono ? "font-mono" : ""} ${props.class ?? ""}`}
    />
  );
}

export function SearchField(props: { value: string; onChange: (value: string) => void; label: string; onFocus?: (on: boolean) => void; onRef?: (input: InputRef) => void }) {
  let input: InputRef | undefined;
  return (
    <View class="h-8 flex-row items-center gap-2 rounded-(--radius) bg-hover px-2.5" onPress={() => input?.focus()}>
      <Icon small name="search" class="tint-muted-foreground" />
      <Input
        ref={(r: InputRef) => {
          input = r;
          props.onRef?.(r);
        }}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        placeholder={props.label}
        accessibilityLabel={props.label}
        autoCorrect={false}
        onFocus={() => props.onFocus?.(true)}
        onBlur={() => props.onFocus?.(false)}
        class="min-w-0 flex-1 text-[13px] text-foreground placeholder:text-muted-foreground"
      />
    </View>
  );
}

/** Several lines of text that grow with their content up to `max` points. */
export function TextArea(props: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  class?: string;
  onSubmit?: () => void;
  onRef?: (input: InputRef) => void;
}) {
  return (
    <Input
      multiline
      ref={(r: InputRef) => props.onRef?.(r)}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      placeholder={props.placeholder ?? ""}
      accessibilityLabel={props.label}
      submitBehavior={props.onSubmit ? "submit" : "newline"}
      onSubmit={() => props.onSubmit?.()}
      class={`px-2.5 py-2 ${FIELD} ${props.class ?? ""}`}
    />
  );
}

export interface Option {
  value: string;
  title: string;
}

/** A choice; `plain` leaves out the border, for toolbars. */
export function Select(props: {
  items: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  icon?: IconName;
  plain?: boolean;
  class?: string;
}) {
  const title = () => props.items.find((i) => i.value === props.value)?.title ?? t("choose");
  return (
    <BaseSelect
      items={[...props.items]}
      value={props.value}
      onChange={({ value }) => value !== null && props.onChange(value)}
      accessibilityLabel={props.label}
      offset={4}
      popupClass="max-h-80 rounded-(--radius-panel) border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-lg"
      backdropClass="bg-scrim"
      itemClass="rounded-md px-2 py-1.5 text-[13px] focus:bg-accent hover:bg-accent disabled:opacity-50"
      trigger={
        <View
          class={`h-8 flex-row items-center gap-2 rounded-(--radius) px-2.5 transition-colors duration-150 hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${props.plain ? "" : "border border-input"} ${props.class ?? ""}`}
        >
          <If when={props.icon}>{(name) => <Icon name={name()} class="tint-muted-foreground" />}</If>
          <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{title()}</Text>
          <Icon small name="chevronDown" class="tint-muted-foreground" />
        </View>
      }
    />
  );
}

export function Switch(props: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <BaseSwitch
      checked={props.checked}
      onChange={({ checked }) => props.onChange(checked)}
      disabled={props.disabled ?? false}
      accessibilityLabel={props.label}
      class="rounded-full focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
      trackClass="w-9 rounded-full bg-input p-0.5 transition-colors duration-150 checked:bg-primary motion-reduce:transition-none"
      thumbClass="size-4 rounded-full bg-background transition-transform duration-150 checked:translate-x-4 motion-reduce:transition-none"
    />
  );
}

/** A setting: what it is on the left, its control on the right, or under it when narrow. */
export function SettingRow(props: { title: string; help?: string; wide?: boolean; children?: JSX.Element }) {
  return (
    <View class={`${props.wide ? "gap-2" : "min-h-8 flex-row items-center justify-between gap-3"} py-2.5`}>
      <View class={props.wide ? "gap-0.5" : "min-w-0 flex-1 gap-0.5"}>
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        <If when={props.help}>
          <Text class="text-[13px] leading-5 text-muted-foreground">{props.help}</Text>
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** Whether `copied` was just pressed: a check for a moment, in place of a toast. */
export function flash(ms = 1400) {
  const on = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    on,
    show() {
      clearTimeout(timer);
      on.set(true);
      timer = setTimeout(() => on.set(false), ms);
    },
  };
}
