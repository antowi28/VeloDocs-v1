export function formatIfcClassName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'IfcProduct';
  if (/^Ifc[A-Z][A-Za-z0-9_]*$/.test(trimmed)) return trimmed;
  const known: Record<string, string> = {
    IFCWALL: 'IfcWall',
    IFCWALLSTANDARDCASE: 'IfcWallStandardCase',
    IFCCURTAINWALL: 'IfcCurtainWall',
    IFCSLAB: 'IfcSlab',
    IFCBEAM: 'IfcBeam',
    IFCCOLUMN: 'IfcColumn',
    IFCDOOR: 'IfcDoor',
    IFCWINDOW: 'IfcWindow',
    IFCROOF: 'IfcRoof',
    IFCSTAIR: 'IfcStair',
    IFCSTAIRFLIGHT: 'IfcStairFlight',
    IFCRAMP: 'IfcRamp',
    IFCRAMPFLIGHT: 'IfcRampFlight',
    IFCRAILING: 'IfcRailing',
    IFCCOVERING: 'IfcCovering',
    IFCFOOTING: 'IfcFooting',
    IFCPILE: 'IfcPile',
    IFCMEMBER: 'IfcMember',
    IFCPLATE: 'IfcPlate',
    IFCDUCTSEGMENT: 'IfcDuctSegment',
    IFCDUCTFITTING: 'IfcDuctFitting',
    IFCPIPESEGMENT: 'IfcPipeSegment',
    IFCPIPEFITTING: 'IfcPipeFitting',
    IFCCHILLER: 'IfcChiller',
    IFCFAN: 'IfcFan',
    IFCPUMP: 'IfcPump',
    IFCELECTRICDISTRIBUTIONBOARD: 'IfcElectricDistributionBoard',
    IFCLIGHTFIXTURE: 'IfcLightFixture',
    IFCBUILDINGELEMENTPROXY: 'IfcBuildingElementProxy',
    IFCFURNISHINGELEMENT: 'IfcFurnishingElement',
    IFCPRODUCT: 'IfcProduct',
  };
  const upper = trimmed.toUpperCase();
  if (known[upper]) return known[upper];
  if (upper.startsWith('IFC')) {
    const rest = upper.slice(3);
    return `Ifc${rest.charAt(0)}${rest.slice(1).toLowerCase()}`;
  }
  return trimmed;
}
