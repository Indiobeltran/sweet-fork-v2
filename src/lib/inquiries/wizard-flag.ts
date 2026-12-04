export function isInquiryWizardV4Enabled(): boolean {
  return process.env.NEXT_PUBLIC_INQUIRY_WIZARD_V4 === "true";
}
