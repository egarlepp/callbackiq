import { redirect } from "next/navigation";

/** Old research links open the company's page, at its research brief. */
export default async function CompanyResearchRedirect({ params }: { params: Promise<{ companyId: string }> }): Promise<never> {
  const { companyId } = await params;
  redirect(`/companies/${encodeURIComponent(companyId)}#research`);
}
