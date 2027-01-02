import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Sheet } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useText } from "@/dev/gallery/options";
import { Row, Section } from "@/dev/gallery/sample";
import { notify } from "@/lib/notify";

export function Menus() {
  const text = useText();
  return (
    <Section title="Menus and tips">
      <Row label="Menu">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Open the menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{text("Table")}</DropdownMenuLabel>
            <DropdownMenuItem>
              <span className="truncate">{text("Rename…")}</span>
              <DropdownMenuShortcut>⌘R</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled>Not possible here</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked>Show row numbers</DropdownMenuCheckboxItem>
            <DropdownMenuRadioGroup value="asc">
              <DropdownMenuRadioItem value="asc">Ascending</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="desc">Descending</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive">Drop…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ContextMenu>
          <ContextMenuTrigger className="grid h-8 place-items-center rounded-lg border border-dashed px-3 text-sm text-muted-foreground">
            Right-click here
          </ContextMenuTrigger>
          <ContextMenuContent className="max-w-72">
            <ContextMenuItem>
              <span className="truncate">{text("Copy")}</span>
              <ContextMenuShortcut>⌘C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled>Not possible here</ContextMenuItem>
            <ContextMenuCheckboxItem checked>Wrap long values</ContextMenuCheckboxItem>
            <ContextMenuSub>
              <ContextMenuSubTrigger>Copy as</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem>CSV</ContextMenuItem>
                <ContextMenuItem>JSON</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive">Delete row</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </Row>
      <Row label="Small windows">
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">Open the popover</Button>
          </PopoverTrigger>
          <PopoverContent align="start">
            <PopoverHeader>
              <PopoverTitle className="wrap-anywhere">{text("Columns")}</PopoverTitle>
              <PopoverDescription>Choose what is shown.</PopoverDescription>
            </PopoverHeader>
            <Input aria-label="Find a column" placeholder="Find a column" />
          </PopoverContent>
        </Popover>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline">Point here for a tip</Button>
          </TooltipTrigger>
          <TooltipContent className="wrap-anywhere">{text("Reload")}</TooltipContent>
        </Tooltip>
      </Row>
      <Row label="Command list">
        <Command className="h-64 w-full max-w-md rounded-lg border">
          <CommandInput placeholder="Search" />
          <CommandList>
            <CommandEmpty>Nothing with that name.</CommandEmpty>
            <CommandGroup heading="Tables">
              <CommandItem>
                <span className="truncate">{text("orders")}</span>
                <CommandShortcut>public</CommandShortcut>
              </CommandItem>
              <CommandItem>users</CommandItem>
              <CommandItem variant="quiet">Show 3 more</CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Commands">
              <CommandItem variant="destructive">Drop…</CommandItem>
              <CommandItem disabled>Not possible here</CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </Row>
    </Section>
  );
}

export function Dialogs() {
  const text = useText();
  const [sheet, setSheet] = useState(false);
  return (
    <Section title="Dialogs">
      <Row label="In the middle">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Open the dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{text("Rename orders")}</DialogTitle>
              <DialogDescription>{text("Views that use it keep working.")}</DialogDescription>
            </DialogHeader>
            <Input aria-label="New name" defaultValue={text("orders")} />
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <DialogClose asChild>
                <Button>Rename</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline">Ask a question</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{text("Drop orders?")}</AlertDialogTitle>
              <AlertDialogDescription>
                {text("Its rows go with it. This can't be undone.")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive">Drop orders</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Row>
      <Row label="At the side">
        <Button variant="outline" onClick={() => setSheet(true)}>
          Open the sheet
        </Button>
        {sheet && (
          <Sheet onClose={() => setSheet(false)}>
            <DialogHeader>
              <DialogTitle>{text("New table")}</DialogTitle>
              <DialogDescription>Type something, then press Escape: it asks.</DialogDescription>
            </DialogHeader>
            <Input aria-label="Name" defaultValue={text("")} placeholder="Name" />
            <DialogFooter>
              <Button onClick={() => setSheet(false)}>Create table</Button>
            </DialogFooter>
          </Sheet>
        )}
      </Row>
      <Row label="Messages">
        <Button variant="outline" onClick={() => notify(text("Saved 3 rows"))}>
          Done
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            notify(text("Could not copy"), {
              failed: true,
              description: text("The clipboard is not available."),
            })
          }
        >
          Failed
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            notify(text("Deleted the query"), {
              action: { label: "Undo", onClick: () => notify("Restored") },
            })
          }
        >
          With a button
        </Button>
      </Row>
    </Section>
  );
}
