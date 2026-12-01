import { decennaleGarantieRows } from "@/lib/decennale-garanties-affichage"

export function DecennaleGarantiesTable({
  data,
}: {
  data: {
    franchise?: unknown
    plafond?: unknown
    chiffreAffaires?: unknown
    activites?: unknown
    garantiesListees?: unknown
  }
}) {
  const rows = decennaleGarantieRows(data)
  return (
    <table className="garanties-table w-full border-collapse border border-[#e5e5e5]">
      <thead>
        <tr className="bg-[#dbeafe]">
          <th className="border border-[#e5e5e5] p-3 text-left text-base font-bold">Garanties</th>
          <th className="border border-[#e5e5e5] p-3 text-left text-base font-bold">Description</th>
          <th className="border border-[#e5e5e5] p-3 text-right text-base font-bold">Plafond</th>
          <th className="border border-[#e5e5e5] p-3 text-right text-base font-bold">Franchise</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.nom}>
            <td className="border border-[#e5e5e5] p-3 text-lg font-bold text-black">{row.nom}</td>
            <td className="border border-[#e5e5e5] p-3 text-sm text-[#171717]">
              <p>{row.description}</p>
              {row.ouvrages && row.ouvrages.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {row.ouvrages.map((ouvrage) => (
                    <li key={ouvrage}>{ouvrage}</li>
                  ))}
                </ul>
              ) : null}
            </td>
            <td className="border border-[#e5e5e5] p-3 text-right text-lg font-bold text-black">{row.plafond}</td>
            <td className="border border-[#e5e5e5] p-3 text-right text-lg font-bold text-black">{row.franchise}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
