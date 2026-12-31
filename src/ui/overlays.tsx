import type { JSX } from "nsh";
import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Dialog, Menu as BaseMenu, MenuItem as BaseItem } from "nsh/base";
import { said } from "../store/said";
import { Button } from "./button";
import { Icon, type IconName } from "./icon";

export function Menu(props: { trigger: JSX.Element; children?: JSX.Element }) {
  return (
    <BaseMenu
      offset={4}
      popupClass="min-w-52 rounded-(--radius-panel) border border-border bg-popover p-1 shadow-lg"
      backdropClass="bg-scrim"
      trigger={props.trigger}
    >
      {props.children}
    </BaseMenu>
  );
}

export function MenuItem(props: { icon: IconName; label: string; onSelect: () => void; danger?: boolean }) {
  return (
    <BaseItem
      onSelect={() => props.onSelect()}
      class="h-8 flex-row items-center gap-2.5 rounded-md px-2 hover:bg-accent focus:bg-accent"
    >
      <Icon name={props.icon} class={props.danger ? "tint-destructive" : "tint-muted-foreground"} />
      <Text class={`text-[13px] ${props.danger ? "text-destructive" : "text-popover-foreground"}`}>{props.label}</Text>
    </BaseItem>
  );
}

interface Question {
  title: string;
  message: string;
  action: string;
  onConfirm: () => void;
}

const question = signal<Question | null>(null);

/** Asks before something that cannot be undone. */
export const confirm = (q: Question) => question.set(q);

/** Shows what `confirm` asks; once, in the window's root. */
export function Confirm() {
  const close = () => question.set(null);
  return (
    <Dialog
      open={question() !== null}
      onOpenChange={({ open }) => !open && close()}
      animation="fade"
      role="alertdialog"
      accessibilityLabel={question()?.title ?? ""}
      backdropClass="bg-scrim"
      class="m-auto w-96 max-w-[90%] gap-5 rounded-(--radius-panel) border border-border bg-popover p-5"
    >
      <View class="gap-1.5">
        <Text class="text-base font-semibold text-popover-foreground">{question()?.title ?? ""}</Text>
        <Text class="text-[13px] leading-5 text-muted-foreground">{question()?.message ?? ""}</Text>
      </View>
      <View class="flex-row justify-end gap-2">
        <Button label={t("cancel")} onPress={close} />
        <Button
          label={question()?.action ?? ""}
          variant="danger"
          onPress={() => {
            question()?.onConfirm();
            close();
          }}
        />
      </View>
    </Dialog>
  );
}

const problem = signal<string | null>(null);
let hide: ReturnType<typeof setTimeout> | undefined;

/** Says that something failed, or did nothing, until dismissed or a while passed. */
export function notify(message: unknown) {
  clearTimeout(hide);
  problem.set(said(message));
  hide = setTimeout(() => problem.set(null), 9000);
}

/** Shows what `notify` says, in the window's root and in a dialog that covers it. */
export function Notice() {
  return (
    <If when={problem()}>
      {(message) => (
        <View class="absolute inset-x-4 bottom-20 z-10 items-center">
          <View
            role="alert"
            class="max-w-xl flex-row items-start gap-3 rounded-(--radius-panel) border border-border bg-popover py-3 pl-4 pr-3 shadow-lg"
        >
            <View class="mt-2"><Icon name="alert" class="tint-destructive" /></View>
            <Text class="min-w-0 shrink select-text py-1.5 text-[13px] leading-5 text-popover-foreground">{message()}</Text>
            <Button label={t("dismiss")} variant="ghost" onPress={() => problem.set(null)} />
          </View>
        </View>
      )}
    </If>
  );
}
