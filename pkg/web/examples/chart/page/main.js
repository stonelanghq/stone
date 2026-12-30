import uPlot from "../node_modules/uplot/dist/uPlot.esm.js";
import { uplotPort } from "./uplot-port.js";

(window.__bw_ports ??= {}).uplot = uplotPort(uPlot);
await import("/js/blood-boot.js");
