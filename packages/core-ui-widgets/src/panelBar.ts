import { toolbarIcons } from "./utils/icons";
import { l10n } from "./strings";

/**
 * The button bar every side panel wears along its top edge.
 *
 * Both sidebars build their bar through here so a button added for one appears
 * the same in the other. The bar sits above the panel's cards, apart from
 * them: actions start at the left edge in the order they are added, and the
 * close button keeps the right edge whatever else arrives.
 */
export class PanelBar {
  private readonly bar: HTMLElement;
  /** Null until a close button is added; every other button goes before it. */
  private closeBtn: HTMLElement | null = null;

  constructor(panel: HTMLElement) {
    this.bar = document.createElement("div");
    this.bar.className = "panelBar";
    // First child: the bar owns the panel's top edge, and the content the panel
    // adds afterwards is inset below it by the stylesheet.
    panel.insertBefore(this.bar, panel.firstChild);
  }

  /** Adds an icon button, to the left of the close button when there is one. */
  public addButton(icon: string, title: string, onClick: () => void): HTMLElement {
    const button = document.createElement("div");
    button.className = "iconBtn panelBarBtn";
    button.title = title;
    button.innerHTML = icon;
    button.addEventListener("click", onClick);
    // Before the close button rather than after it: close holds the right edge
    // so it stays where the user learned it, however the bar grows.
    this.bar.insertBefore(button, this.closeBtn);
    return button;
  }

  /** The close button: hides the panel it belongs to, and holds the right edge. */
  public addCloseButton(onClose: () => void): HTMLElement {
    // The stroked cross, like the bar's other glyphs, so it takes the theme's
    // text colour rather than drawing black on a dark theme.
    this.closeBtn = this.addButton(toolbarIcons.cross, l10n.panelClose, onClose);
    this.closeBtn.classList.add("panelBarClose");
    return this.closeBtn;
  }
}
