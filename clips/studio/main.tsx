// Ajustar: VidEditor's Studio editor on one kit clip (work/clips/<slug>/), opened as /studio.html?c=<slug>.
import { createRoot } from "react-dom/client";
import ReviewEditor from "./studio/review/ReviewEditor";

const slug = new URLSearchParams(location.search).get("c") || "c01";
createRoot(document.getElementById("root")!).render(<ReviewEditor id={slug} onBack={() => { location.href = "/#ajustar"; }} />);
