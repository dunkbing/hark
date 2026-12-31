import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Progress } from "nsh/base";
import { addLanguage, cancelDownload, downloadSize, isMine, languageName, LANGUAGES, megabytes, progress, removeLanguage, type Language } from "../store/languages";
import { busy } from "../store/recorder";
import { Button, IconButton } from "../ui/button";
import { SearchField } from "../ui/fields";
import { notify } from "../ui/overlays";

/** Shown before the user searches. */
const COMMON = ["en", "vi", "es", "fr", "de", "pt", "it", "zh-Hans", "ja"];

/** Without accents, which one may leave out when typing. */
const bare = (text: string) => text.trim().toLowerCase().replace(/đ/g, "d").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const matches = (query: string) => {
  const q = bare(query);
  if (q) return LANGUAGES.filter((l) => bare(languageName(l.code)).includes(q) || bare(l.name).includes(q));
  const mine = LANGUAGES.filter((l) => isMine(l) || progress(l) !== null);
  const common = COMMON.flatMap((code) => LANGUAGES.filter((l) => l.code === code && !mine.includes(l)));
  return [...mine, ...common];
};

const ROW = 48;

/** The languages to choose from, with their downloads. `fit` shows only as many as there is room for, so nothing scrolls. */
export function Languages(props: { fit?: boolean }) {
  const query = signal("");
  const room = signal(0);
  const found = () => matches(query());
  const rows = () => Math.floor(room() / ROW);
  const cut = () => props.fit === true && found().length > rows();
  // While searching, the last row says how many more there are.
  const shown = () => (cut() ? found().slice(0, Math.max(0, query().trim() ? rows() - 1 : rows())) : found());
  return (
    <View class={`gap-2 ${props.fit ? "min-h-0 flex-1" : ""}`}>
      <SearchField value={query()} onChange={query.set} label={t("languages.search", { count: LANGUAGES.length })} />
      <View class={props.fit ? "min-h-0 flex-1 overflow-hidden" : ""} onLayout={(e) => room.set(e.bounds.size.height)}>
        <Each of={shown()} key={(l) => l.code}>{(language) => <Row language={language()} />}</Each>
        <If when={cut() && query().trim()}>
          <Text class="py-3 text-[13px] text-muted-foreground">{t("languages.more", { count: found().length - shown().length })}</Text>
        </If>
        <If when={!found().length}>
          <Text class="py-3 text-[13px] text-muted-foreground">{t("languages.none")}</Text>
        </If>
      </View>
    </View>
  );
}

function Row(props: { language: Language }) {
  const share = () => progress(props.language);
  const name = () => languageName(props.language.code);
  const size = () => downloadSize(props.language);
  const add = () => addLanguage(props.language).catch(notify);
  const remove = () => (busy() ? notify(t("languages.busy")) : removeLanguage(props.language).catch(notify));
  return (
    <View class="h-12 flex-row items-center gap-3 border-b border-border">
      <Text class="min-w-0 flex-1 text-sm text-foreground" style={{ numberOfLines: 1 }}>{name()}</Text>
      <If
        when={share() !== null}
        else={
          <If when={isMine(props.language)} else={<Button icon={size() ? "download" : "plus"} label={size() ? megabytes(size()) : t("languages.add")} onPress={add} />}>
            <Text class="text-[13px] text-muted-foreground">{t("languages.ready")}</Text>
            <IconButton icon="trash" label={t("languages.remove", { name: name() })} onPress={remove} />
          </If>
        }
      >
        <Progress
          value={(share() ?? 0) * 100}
          accessibilityLabel={t("languages.downloading", { name: name() })}
          class="w-28"
          trackClass="h-1.5 overflow-hidden rounded-full bg-muted"
          indicatorClass="h-full rounded-full bg-primary"
        />
        <Text class="w-9 text-right text-xs tabular-nums text-muted-foreground">{`${Math.floor((share() ?? 0) * 100)}%`}</Text>
        <IconButton icon="x" label={t("languages.cancel")} onPress={() => cancelDownload(props.language)} />
      </If>
    </View>
  );
}
