import {
  Banknote,
  Car,
  ChartColumn,
  Code,
  Coins,
  Dumbbell,
  Fuel,
  HandHeart,
  HardHat,
  House,
  Leaf,
  Megaphone,
  Microchip,
  Satellite,
  Scale,
  Ship,
  Shirt,
  Umbrella,
  Users,
  UtensilsCrossed,
  Wheat,
  Building2,
  Cloud,
  Cpu,
  Factory,
  FlaskConical,
  Gamepad2,
  GraduationCap,
  Handshake,
  HeartPulse,
  Landmark,
  type LucideIcon,
  Plane,
  RadioTower,
  Rocket,
  Shield,
  ShoppingCart,
  Truck,
  Zap,
} from "lucide-react";
import { BADGE_INK, type CompanyIcon, type CompanyLook } from "@/lib/jobs/company-look";

export const COMPANY_ICON_COMPONENTS: Record<CompanyIcon, LucideIcon> = {
  building: Building2,
  cpu: Cpu,
  cloud: Cloud,
  shield: Shield,
  banknote: Banknote,
  heart: HeartPulse,
  flask: FlaskConical,
  cart: ShoppingCart,
  factory: Factory,
  truck: Truck,
  zap: Zap,
  school: GraduationCap,
  landmark: Landmark,
  radio: RadioTower,
  plane: Plane,
  rocket: Rocket,
  handshake: Handshake,
  gamepad: Gamepad2,
  code: Code,
  chart: ChartColumn,
  microchip: Microchip,
  umbrella: Umbrella,
  coins: Coins,
  scale: Scale,
  people: Users,
  megaphone: Megaphone,
  shirt: Shirt,
  utensils: UtensilsCrossed,
  wheat: Wheat,
  house: House,
  hardhat: HardHat,
  car: Car,
  satellite: Satellite,
  ship: Ship,
  fuel: Fuel,
  leaf: Leaf,
  charity: HandHeart,
  dumbbell: Dumbbell,
};

const SIZES = {
  xs: { box: "size-5 rounded-[5px]", icon: "size-3" },
  sm: { box: "size-6 rounded-md", icon: "size-3.5" },
  md: { box: "size-8 rounded-lg", icon: "size-4.5" },
} as const;

/**
 * A company's icon on its color: a light swatch with a navy icon, readable on
 * the navy banner and in both themes. Decorative unless `label` is given.
 */
export function CompanyBadge({ look, size = "sm", label }: { look: CompanyLook; size?: keyof typeof SIZES; label?: string }) {
  const Icon = COMPANY_ICON_COMPONENTS[look.icon];
  const s = SIZES[size];
  return (
    <span
      className={`inline-grid shrink-0 place-items-center ring-1 ring-black/10 ${s.box}`}
      style={{ backgroundColor: look.hex, color: BADGE_INK }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label ?? look.space}
    >
      <Icon className={s.icon} strokeWidth={2.25} aria-hidden />
    </span>
  );
}
