import { keymap, Scroll, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { settings } from "../store/settings";
import { shortcutMode } from "../store/shortcut";
import { Languages } from "./Languages";
import { RecordBar } from "./RecordBar";
import { ShowList } from "./Sidebar";

/** The first run: a language is all TinyScribe needs. */
export function Welcome() {
  return (
    <View class="flex-1 bg-background">
      <TitleBar class="h-12">
        <View class="flex-1" />
      </TitleBar>
      <Scroll class="flex-1" contentClass="w-full max-w-[560px] self-center gap-8 px-6 pb-16 pt-8">
        <View class="gap-3">
          <Text role="header" class="text-3xl font-semibold tracking-tight text-foreground">What do you speak?</Text>
          <Text class="text-[15px] leading-6 text-muted-foreground">
            TinyScribe writes down what you and others say, on this computer and without the internet. It downloads each language once.
          </Text>
        </View>
        <Languages />
      </Scroll>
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
