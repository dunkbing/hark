import { Text } from "nsh";
import { Tab, Tabs } from "nsh/base";

export function Segmented<T extends string>(props: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <Tabs class="h-8 flex-row self-start rounded-(--radius) bg-muted p-0.5" indicatorClass="inset-y-0.5 rounded-md border border-border bg-card">
      <Each of={props.options} key={(o) => o.value}>
        {(option) => (
          <Tab
            selected={props.value === option().value}
            onPress={() => props.onChange(option().value)}
            class="group justify-center rounded-md px-3 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Text class="text-[13px] font-medium text-muted-foreground group-hover:text-foreground group-selected:text-foreground">
              {option().label}
            </Text>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
