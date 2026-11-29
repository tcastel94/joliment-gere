// Bandeau « vedette » : grand bloc en dégradé bleu, texte blanc. Prop : children.
export function Bandeau({ children }: { children: React.ReactNode }) {
  return (
    <section className="jg-entree flex flex-col gap-4 rounded-[28px] bg-vedette p-7 text-white shadow-vedette">
      {children}
    </section>
  );
}
