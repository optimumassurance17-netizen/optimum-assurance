type Props = {
  id?: string
}

export function SignatureCommitmentNotice({ id }: Props) {
  return (
    <aside
      aria-label="Avant de signer"
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-950"
    >
      <p className="font-semibold">Avant de signer</p>
      <p id={id} className="mt-1">
        Relisez le document. Votre signature électronique, une fois son enregistrement confirmé, vaut acceptation
        des conditions du document signé. Elle ne confirme ni l’acceptation du dossier par l’assureur ni la
        prise d’effet des garanties.
      </p>
    </aside>
  )
}
