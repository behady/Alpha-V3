"use client";

import TeethNumberingSettings from "@/components/settings/TeethNumberingSettings";
import ClinicInfoHost from "./ClinicInfoHost";

/**
 * How teeth are shown: International (16) or Palmer (UR6). Owns `toothNumbering` on clinic_info
 * and touches nothing else. Display only — teeth are always saved as international numbers.
 */
export default function TeethNumberingHost({ canEdit }: { canEdit: boolean }) {
  return (
    <ClinicInfoHost
      sectionId="teeth"
      canEdit={canEdit}
      fields={["toothNumbering"]}
      activityLabel="Teeth numbering was updated from settings."
    >
      {({ clinicData, setClinicData, handleSaveClinic, saving, isDirty, discard }) => (
        <TeethNumberingSettings
          clinicData={clinicData}
          setClinicData={setClinicData}
          handleSaveClinic={handleSaveClinic}
          saving={saving}
          isDirty={isDirty}
          discard={discard}
          canEdit={canEdit}
        />
      )}
    </ClinicInfoHost>
  );
}
