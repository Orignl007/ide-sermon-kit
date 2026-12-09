/** "Atalhos": every shortcut of the editor in one scrollable popover (opened by ? / F1 or the keyboard button in the header).
 *  Keep in step with the key handlers in ReviewEditor.tsx and Timeline.tsx: only shortcuts that exist are listed. */
import { useEffect, useRef } from "react";

const GROUPS: [string, [string, string][]][] = [
  ["Reprodução", [
    ["Espaço", "Reproduzir / pausar"], ["J · K · L", "Voltar · pausar · reproduzir"],
    ["← / →", "Um quadro"], ["Shift + ← / →", "1 segundo"], ["Home / End", "Início / fim"],
    ["↑ / ↓", "Corte anterior / próximo"],
  ]],
  ["Edição", [
    ["Ctrl + B  ou  S", "Dividir no cursor"], ["Q", "Apagar à esquerda do cursor"], ["W", "Apagar à direita do cursor"],
    ["Ctrl + C", "Copiar"], ["Ctrl + X", "Recortar"], ["Ctrl + V", "Colar"], ["Ctrl + D", "Duplicar"],
    ["Delete", "Excluir o selecionado"], ["Ctrl + Z", "Desfazer"], ["Ctrl + Shift + Z  ou  Ctrl + Y", "Refazer"],
    ["C", "Nota no tempo atual"], ["T", "Escolher o trecho da fonte (qual parte do vídeo ou áudio o clipe mostra)"],
  ]],
  ["Seleção", [
    ["Clique", "Selecionar"], ["Shift + clique", "Selecionar as cenas até aqui"], ["Ctrl + clique", "Somar / tirar uma cena"], ["Arrastar no vazio", "Selecionar várias cenas"],
    ["Ctrl + A", "Selecionar todas as cenas"], ["Esc", "Cancelar o arraste em andamento; fechar a janela aberta; senão, limpar a seleção"], ["Clique direito", "Menu do item"],
  ]],
  ["Linha do tempo", [
    ["N", "Ímã (encaixe) ligado / desligado"], ["Shift + Z", "Ajustar à tela"], ["Ctrl + = / Ctrl + −", "Mais / menos zoom (no cursor)"],
    ["Roda do mouse", "Rolar as faixas"], ["Shift + roda", "Andar no tempo"], ["Ctrl + roda", "Zoom onde está o mouse"],
    ["Alt + borda da cena", "Mover o corte"], ["Duplo clique na cena", "Trocar a mídia"],
    ["Arrastar um bloco para cima / baixo", "Mudar de linha (textos, legendas, elementos, áudio)"], ["Arrastar a borda de um bloco", "Aparar (cenas, textos, legendas, cartelas, logo, áudio)"],
  ]],
  ["Prévia", [
    ["Arrastar um item", "Mover"], ["Arrastar um canto", "Mudar o tamanho"], ["? ou F1", "Esta lista"],
  ]],
];

export default function Shortcuts({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }, [onClose, anchor]);
  const r = anchor?.getBoundingClientRect();
  const pos = r ? { top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right - 6) } : { top: 52, right: 8 };
  return (
    <div className="shk" ref={ref} style={pos} role="dialog" aria-label="Atalhos">
      <h4>Atalhos</h4>
      <div className="shk-sc">
        {GROUPS.map(([g, rows]) => (
          <div key={g}>
            <h5>{g}</h5>
            {rows.map(([k, what]) => <div key={k} className="r"><span>{what}</span><kbd>{k}</kbd></div>)}
          </div>
        ))}
      </div>
    </div>
  );
}
