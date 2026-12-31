import { openUrl, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { asking, neverAsk } from "../store/donation";
import { Button, IconButton } from "../ui/button";
import { notify } from "../ui/overlays";
import { openSettings } from "./route";

/** The ways to donate. Who takes one is not asked again. */
export function DonateButtons() {
  const go = (url: string) => () => {
    neverAsk();
    void openUrl(url).catch(notify);
  };
  return (
    <View class="flex-row flex-wrap gap-2">
      <Button icon="heart" tint="pink" label={t("donation.sponsor")} onPress={go("https://github.com/sponsors/dunkbing")} />
      <Button icon="coffee" tint="blue" label="Ko-fi" onPress={go("https://ko-fi.com/dunkbing")} />
      <Button icon="cup" tint="orange" label={t("donation.coffee")} onPress={go("https://buymeacoffee.com/dangbinh48a")} />
    </View>
  );
}

/** Under the list of notes: a quiet button, which now and then becomes a card that asks. */
export function DonateCard() {
  return (
    <If
      when={asking()}
      else={
        <View class="flex-row p-2">
          <Button variant="ghost" icon="heart" tint="pink" label={t("donate")} onPress={() => openSettings("about")} />
        </View>
      }
    >
      <View class="gap-2 border-t border-sidebar-border py-3 pl-4 pr-2">
        <View class="flex-row items-start gap-2">
          <Text class="min-w-0 flex-1 pt-1.5 text-[13px] leading-5 text-sidebar-foreground">
            {t("donation.ask")}
          </Text>
          <IconButton icon="x" label={t("donation.not_now")} onPress={() => asking.set(false)} />
        </View>
        <View class="flex-row gap-2">
          <Button label={t("donate")} onPress={() => (asking.set(false), openSettings("about"))} />
          <Button variant="ghost" label={t("donation.never")} onPress={neverAsk} />
        </View>
      </View>
    </If>
  );
}
