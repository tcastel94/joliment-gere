// Page de connexion (direction A) : à gauche un visuel bleu animé avec l'accroche, à droite le formulaire.
// Page publique ; un utilisateur déjà connecté va à l'accueil. Les formes du visuel sont décoratives (aria-hidden) ;
// le nom de l'application est le titre principal de la page ; sur téléphone le visuel passe au-dessus du formulaire. Le thème suit l'appareil (personne n'est encore identifié).
import { redirect } from "next/navigation";
import { sessionCourante } from "@/lib/auth/cookie";
import { FormulaireConnexion } from "./formulaire-connexion";

export default async function PageConnexion() {
  if (await sessionCourante()) redirect("/");
  return (
    <main className="flex min-h-screen flex-col bg-background text-foreground min-[880px]:flex-row">
      <section
        className="relative flex min-h-60 flex-1 items-end overflow-hidden bg-[linear-gradient(150deg,#2f7fe0_0%,#4A9EFF_55%,#8cc4ff_100%)] p-[clamp(28px,5vw,64px)] min-[880px]:min-h-80 min-[880px]:basis-[460px]"
      >
        <div aria-hidden="true" className="jg-flotte absolute top-[12%] right-[10%] size-[220px] rounded-full bg-white/18" />
        <div aria-hidden="true" className="jg-flotte absolute top-[34%] right-[30%] size-[140px] rounded-full bg-white/12 [animation-delay:-3s]" />
        <div aria-hidden="true" className="jg-flotte absolute top-[8%] left-[12%] size-[90px] rotate-12 rounded-[28px] bg-[#0e2a52]/18 [animation-delay:-5s]" />
        <div className="relative flex max-w-[460px] flex-col gap-3.5 text-white">
          <div className="flex items-center gap-3.5">
            <svg aria-hidden="true" width="56" height="56" viewBox="0 0 34 34">
              <circle cx="13" cy="17" r="10" fill="#ffffff" opacity="0.95" />
              <circle cx="21" cy="17" r="10" fill="#0e2a52" opacity="0.35" />
            </svg>
            <h1 className="text-xl font-extrabold tracking-[-0.02em]">Joliment Géré</h1>
          </div>
          <span className="text-[clamp(30px,4vw,44px)] leading-[1.05] font-extrabold tracking-[-0.03em]">Tout est joliment géré chez nous</span>
          <span className="text-lg opacity-90">Les factures, les contrats, les biens et les courriers du foyer, au même endroit.</span>
        </div>
      </section>
      <section className="flex flex-1 items-center justify-center p-[clamp(28px,5vw,64px)] min-[880px]:basis-[420px]">
        <FormulaireConnexion />
      </section>
    </main>
  );
}
