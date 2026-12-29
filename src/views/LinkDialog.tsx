import { signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { transcribeVideo } from "../store/recorder";
import { Button } from "../ui/button";
import { FIELD } from "../ui/fields";

/** The dialog for a video's link is open. */
export const askingLink = signal(false);

const isLink = (text: string) => /^https?:\/\/\S+\.\S+$/.test(text.trim());

export function LinkDialog() {
  const link = signal("");
  const go = () => {
    if (!isLink(link())) return;
    askingLink.set(false);
    void transcribeVideo(link().trim());
    link.set("");
  };
  return (
    <Dialog
      open={askingLink()}
      onOpenChange={({ open }) => askingLink.set(open)}
      animation="fade"
      accessibilityLabel="Transcribe a YouTube link"
      backdropClass="bg-scrim"
      class="m-auto w-[440px] max-w-[90%] gap-4 rounded-(--radius-panel) border border-border bg-popover p-5"
    >
      <Text role="header" class="text-base font-semibold text-popover-foreground">Transcribe a YouTube link</Text>
      <Input
        autoFocus
        value={link()}
        onChange={({ value }) => link.set(value)}
        onSubmit={go}
        placeholder="https://www.youtube.com/watch?v=…"
        accessibilityLabel="Link"
        autoCorrect={false}
        class={`h-9 px-2.5 ${FIELD}`}
      />
      <View class="flex-row justify-end gap-2">
        <Button label="Cancel" onPress={() => askingLink.set(false)} />
        <Button label="Transcribe" variant="primary" disabled={!isLink(link())} onPress={go} />
      </View>
    </Dialog>
  );
}
