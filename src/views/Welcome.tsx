import { keymap, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { ready } from "../store/languages";
import { settings } from "../store/settings";
import { shortcutMode } from "../store/shortcut";
import { Button } from "../ui/button";
import { Languages } from "./Languages";
import { RecordBar } from "./RecordBar";
import { ShowList } from "./Sidebar";

/** The first run: a language is all TinyScribe needs. The user goes on when they have all of theirs. */
export function Welcome(props: { onDone: () => void }) {
  return (
    <View class="flex-1 bg-background">
      <TitleBar class="h-12">
        <View class="flex-1" />
      </TitleBar>
      <View class="min-h-0 w-full max-w-[560px] flex-1 gap-6 self-center px-6 pb-6 pt-6">
        <View class="gap-3">
          <Text role="header" class="text-3xl font-semibold tracking-tight text-foreground">What do you speak?</Text>
          <Text class="text-[15px] leading-6 text-muted-foreground">
            TinyScribe writes down what you and others say, on this computer and without the internet. It downloads each language once.
          </Text>
        </View>
        <Languages fit />
        <Button label="Continue" variant="primary" disabled={!ready().length} onPress={() => props.onDone()} class="self-end" />
      </View>
    </View>
  );
}

/** Beside the list, when no note is chosen. */
export function NothingOpen() {
  return (
    <View class="min-w-0 flex-1 bg-background">
      <TitleBar class="h-12">
        <View class="flex-1 flex-row items-center px-3">
          <ShowList />
        </View>
      </TitleBar>
      <View class="flex-1 justify-center gap-2 self-center px-6">
        <Text role="header" class="text-2xl font-semibold tracking-tight text-foreground">Press Record and talk.</Text>
        <Text class="max-w-sm text-[15px] leading-6 text-muted-foreground">
          {shortcutMode() === "hold" || shortcutMode() === "press"
            ? `Or press ${keymap.label(settings().shortcut)} in any app, and TinyScribe types what you say there.`
            : "Your words become a note as you say them."}
          {" You can also drop an audio or video file here."}
        </Text>
      </View>
      <RecordBar />
    </View>
  );
}
