import { ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { BusyLabel } from "@/components/BusyLabel";
import { HoldButton } from "@/components/HoldButton";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useText } from "@/dev/gallery/options";
import { Row, Section } from "@/dev/gallery/sample";
import { SHOWS } from "@/dev/gallery/shown";
import { notify } from "@/lib/notify";

type ButtonProps = ComponentProps<typeof Button>;
const VARIANTS = [
  "default",
  "outline",
  "secondary",
  "ghost",
  "quiet",
  "picked",
  "destructive",
  "link",
] as const;
const SIZES = ["xs", "sm", "default", "lg"] as const;
const ICON_SIZES = ["icon-xs", "icon-sm", "icon", "icon-lg"] as const;
const STATES: [string, ButtonProps & { "data-show"?: (typeof SHOWS)[number] }][] = [
  ["rest", {}],
  ["hover", { "data-show": "hover" }],
  ["press", { "data-show": "press" }],
  ["focus", { "data-show": "focus" }],
  ["open", { "aria-expanded": true }],
  ["wrong", { "aria-invalid": true }],
  ["off", { disabled: true }],
];

export function Buttons() {
  const text = useText();
  return (
    <Section title="Buttons">
      {VARIANTS.map((variant) => (
        <Row key={variant} label={variant}>
          {STATES.map(([state, props]) => (
            <Button key={state} variant={variant} className="max-w-full" {...props}>
              <span className="truncate">{text(state)}</span>
            </Button>
          ))}
          <Button variant={variant} disabled>
            <BusyLabel busy working="Saving…">
              Save 3 rows
            </BusyLabel>
          </Button>
        </Row>
      ))}
      <Row label="Sizes">
        {SIZES.map((size) => (
          <Button key={size} size={size} variant="outline">
            <PlusIcon /> {size}
          </Button>
        ))}
        {ICON_SIZES.map((size) => (
          <Button key={size} size={size} variant="outline" aria-label={size}>
            <PlusIcon />
          </Button>
        ))}
      </Row>
      <Row label="Two in one">
        <div className="flex gap-px">
          <Button join="left">Run</Button>
          <Button join="right" aria-label="More ways to run">
            <ChevronDownIcon />
          </Button>
        </div>
      </Row>
      <Row label="Hold for two seconds">
        <span id="gallery-type-label" className="sr-only">
          Or type the name
        </span>
        <HoldButton typeId="gallery-type" disabled={false} onConfirm={() => notify("Held")}>
          Drop orders
        </HoldButton>
        <Input id="gallery-type" aria-labelledby="gallery-type-label" className="w-40" />
      </Row>
    </Section>
  );
}

export function Fields() {
  const text = useText();
  return (
    <Section title="Fields">
      <Row label="Input">
        <Label htmlFor="gallery-input">{text("Name")}</Label>
        <Input id="gallery-input" className="w-48" defaultValue={text("orders")} />
        <Input aria-label="Empty" className="w-48" placeholder={text("Search connections")} />
        {SHOWS.map((state) => (
          <Input
            key={state}
            aria-label={state}
            className="w-24"
            defaultValue={state}
            data-show={state}
          />
        ))}
        <Input aria-label="Wrong" className="w-48" defaultValue="70000" aria-invalid />
        <Input aria-label="Off" className="w-48" defaultValue={text("orders")} disabled />
      </Row>
      <Row label="With parts inside">
        <InputGroup className="w-64">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput aria-label="Search" defaultValue={text("orders")} />
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear">
              <XIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </Row>
      <Row label="Textarea">
        <Textarea aria-label="Note" className="w-72" defaultValue={text("A note")} />
        <Textarea aria-label="Wrong note" className="w-72" aria-invalid />
        <Textarea aria-label="Note, off" className="w-72" defaultValue="A note" disabled />
      </Row>
      <Row label="Checkbox and radio">
        {[false, true].flatMap((disabled) =>
          [false, true].map((on) => (
            <label key={`${disabled} ${on}`} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" defaultChecked={on} disabled={disabled} />
              <input type="radio" defaultChecked={on} disabled={disabled} />
              {`${on ? "on" : "not on"}${disabled ? ", off" : ""}`}
            </label>
          )),
        )}
      </Row>
    </Section>
  );
}

export function Choices() {
  const text = useText();
  const [part, setPart] = useState<"data" | "structure">("data");
  return (
    <Section title="Choosing">
      <Row label="Select">
        {(["default", "sm"] as const).map((size) => (
          <Select key={size} defaultValue="asc">
            <SelectTrigger size={size} aria-label={`Order, ${size}`} className="max-w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Order</SelectLabel>
                <SelectItem value="asc">{text("Ascending")}</SelectItem>
                <SelectItem value="desc">Descending</SelectItem>
              </SelectGroup>
              <SelectSeparator />
              <SelectItem value="off" disabled>
                Not possible here
              </SelectItem>
            </SelectContent>
          </Select>
        ))}
        {SHOWS.map((state) => (
          <Select key={state}>
            <SelectTrigger aria-label={`Order, ${state}`} data-show={state}>
              <SelectValue placeholder={state} />
            </SelectTrigger>
          </Select>
        ))}
        <Select disabled>
          <SelectTrigger aria-label="Order, off">
            <SelectValue placeholder="Off" />
          </SelectTrigger>
        </Select>
      </Row>
      <Row label="Two parts">
        <Segmented
          label="Part"
          value={part}
          onChange={setPart}
          options={[
            { value: "data", label: text("Data") },
            { value: "structure", label: "Structure" },
          ]}
        />
      </Row>
      {(["default", "line"] as const).map((variant) => (
        <Row key={variant} label={`Tabs, ${variant}`}>
          <Tabs defaultValue="one" className="max-w-full">
            <TabsList variant={variant} className="max-w-full">
              <TabsTrigger value="one" className="max-w-64 flex-none">
                <span className="truncate">{text("General")}</span>
              </TabsTrigger>
              <TabsTrigger value="two">SSL</TabsTrigger>
              {SHOWS.map((state) => (
                <TabsTrigger key={state} value={state} data-show={state}>
                  {state}
                </TabsTrigger>
              ))}
              <TabsTrigger value="three" disabled>
                Off
              </TabsTrigger>
            </TabsList>
            <TabsContent value="one">What is in the first</TabsContent>
            <TabsContent value="two">What is in the second</TabsContent>
          </Tabs>
        </Row>
      ))}
    </Section>
  );
}
