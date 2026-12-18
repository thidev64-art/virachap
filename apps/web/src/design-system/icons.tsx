/**
 * Jeu d'icônes ViraChap — Phosphor (https://phosphoricons.com), importé localement.
 * Point d'entrée unique : chaque icône a un poids par défaut cohérent ; la taille suit le CSS
 * (1em par défaut). Navigation / actions rapides en "duotone", icônes en ligne en "bold".
 */
import { forwardRef, type ComponentType } from 'react';
import type { IconProps, IconWeight } from '@phosphor-icons/react';
// Imports unitaires : seul le code des icônes utilisées est embarqué.
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { HandCoinsIcon } from '@phosphor-icons/react/dist/csr/HandCoins';
import { LinkSimpleIcon } from '@phosphor-icons/react/dist/csr/LinkSimple';
import { WhatsappLogoIcon } from '@phosphor-icons/react/dist/csr/WhatsappLogo';
import { ArrowDownLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowDownLeft';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise';
import { ArrowsDownUpIcon } from '@phosphor-icons/react/dist/csr/ArrowsDownUp';
import { BackspaceIcon } from '@phosphor-icons/react/dist/csr/Backspace';
import { BellIcon } from '@phosphor-icons/react/dist/csr/Bell';
import { CardholderIcon } from '@phosphor-icons/react/dist/csr/Cardholder';
import { HeadsetIcon } from '@phosphor-icons/react/dist/csr/Headset';
import { CameraIcon } from '@phosphor-icons/react/dist/csr/Camera';
import { CameraSlashIcon } from '@phosphor-icons/react/dist/csr/CameraSlash';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise';
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy';
import { ExportIcon } from '@phosphor-icons/react/dist/csr/Export';
import { EyeIcon } from '@phosphor-icons/react/dist/csr/Eye';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { HouseIcon } from '@phosphor-icons/react/dist/csr/House';
import { InfoIcon } from '@phosphor-icons/react/dist/csr/Info';
import { KeyIcon } from '@phosphor-icons/react/dist/csr/Key';
import { KeyboardIcon } from '@phosphor-icons/react/dist/csr/Keyboard';
import { LightningIcon } from '@phosphor-icons/react/dist/csr/Lightning';
import { LockIcon } from '@phosphor-icons/react/dist/csr/Lock';
import { MonitorIcon } from '@phosphor-icons/react/dist/csr/Monitor';
import { MoonIcon } from '@phosphor-icons/react/dist/csr/Moon';
import { PaletteIcon } from '@phosphor-icons/react/dist/csr/Palette';
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { QrCodeIcon } from '@phosphor-icons/react/dist/csr/QrCode';
import { ScanIcon } from '@phosphor-icons/react/dist/csr/Scan';
import { FlagIcon } from '@phosphor-icons/react/dist/csr/Flag';
import { SealCheckIcon } from '@phosphor-icons/react/dist/csr/SealCheck';
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck';
import { ShieldWarningIcon } from '@phosphor-icons/react/dist/csr/ShieldWarning';
import { SignOutIcon } from '@phosphor-icons/react/dist/csr/SignOut';
import { StorefrontIcon } from '@phosphor-icons/react/dist/csr/Storefront';
import { SunIcon } from '@phosphor-icons/react/dist/csr/Sun';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { TrayIcon } from '@phosphor-icons/react/dist/csr/Tray';
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle';
import { WalletIcon } from '@phosphor-icons/react/dist/csr/Wallet';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { WarningIcon } from '@phosphor-icons/react/dist/csr/Warning';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { StarIcon } from '@phosphor-icons/react/dist/csr/Star';
import { UserIcon } from '@phosphor-icons/react/dist/csr/User';
import { AtIcon } from '@phosphor-icons/react/dist/csr/At';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { UserPlusIcon } from '@phosphor-icons/react/dist/csr/UserPlus';
import { ChartBarIcon } from '@phosphor-icons/react/dist/csr/ChartBar';
import { ClipboardTextIcon } from '@phosphor-icons/react/dist/csr/ClipboardText';
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { GaugeIcon } from '@phosphor-icons/react/dist/csr/Gauge';
import { HardDrivesIcon } from '@phosphor-icons/react/dist/csr/HardDrives';
import { ListBulletsIcon } from '@phosphor-icons/react/dist/csr/ListBullets';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { ReceiptIcon } from '@phosphor-icons/react/dist/csr/Receipt';
import { SnowflakeIcon } from '@phosphor-icons/react/dist/csr/Snowflake';
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree';
import { VaultIcon } from '@phosphor-icons/react/dist/csr/Vault';
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple';
import { MegaphoneIcon } from '@phosphor-icons/react/dist/csr/Megaphone';
import { TicketIcon } from '@phosphor-icons/react/dist/csr/Ticket';
import { SlidersHorizontalIcon } from '@phosphor-icons/react/dist/csr/SlidersHorizontal';
import { PowerIcon } from '@phosphor-icons/react/dist/csr/Power';
import { PulseIcon } from '@phosphor-icons/react/dist/csr/Pulse';
import { DatabaseIcon } from '@phosphor-icons/react/dist/csr/Database';
import { SirenIcon } from '@phosphor-icons/react/dist/csr/Siren';
import { ListIcon } from '@phosphor-icons/react/dist/csr/List';

export type { IconProps, IconWeight };
export type AppIcon = ComponentType<IconProps>;

function withWeight(Icon: ComponentType<IconProps>, weight: IconWeight, name: string): AppIcon {
  const C = forwardRef<SVGSVGElement, IconProps>((props, ref) => <Icon ref={ref} weight={weight} aria-hidden {...props} />);
  C.displayName = name;
  return C as AppIcon;
}

// Navigation & actions rapides (duotone : profondeur douce)
export const House = withWeight(HouseIcon, 'duotone', 'House');
export const History = withWeight(ClockCounterClockwiseIcon, 'duotone', 'History');
export const Send = withWeight(PaperPlaneTiltIcon, 'duotone', 'Send');
export const ScanLine = withWeight(ScanIcon, 'duotone', 'ScanLine');
export const UserRound = withWeight(UserCircleIcon, 'duotone', 'UserRound');
export const QrCode = withWeight(QrCodeIcon, 'duotone', 'QrCode');
export const Bell = withWeight(BellIcon, 'duotone', 'Bell');
export const Headset = withWeight(HeadsetIcon, 'duotone', 'Headset');
export const Cardholder = withWeight(CardholderIcon, 'duotone', 'Cardholder');
export const Store = withWeight(StorefrontIcon, 'duotone', 'Store');
export const Wallet = withWeight(WalletIcon, 'duotone', 'Wallet');
export const Zap = withWeight(LightningIcon, 'fill', 'Zap');
export const Inbox = withWeight(TrayIcon, 'duotone', 'Inbox');
export const KeyRound = withWeight(KeyIcon, 'duotone', 'KeyRound');
export const Palette = withWeight(PaletteIcon, 'duotone', 'Palette');
export const LogOut = withWeight(SignOutIcon, 'bold', 'LogOut');
export const Sun = withWeight(SunIcon, 'duotone', 'Sun');
export const Moon = withWeight(MoonIcon, 'duotone', 'Moon');
export const Monitor = withWeight(MonitorIcon, 'duotone', 'Monitor');
export const Camera = withWeight(CameraIcon, 'duotone', 'Camera');
export const CameraOff = withWeight(CameraSlashIcon, 'duotone', 'CameraOff');
export const Keyboard = withWeight(KeyboardIcon, 'duotone', 'Keyboard');
export const Lock = withWeight(LockIcon, 'duotone', 'Lock');
export const ShieldCheck = withWeight(ShieldCheckIcon, 'duotone', 'ShieldCheck');
export const Flag = withWeight(FlagIcon, 'duotone', 'Flag');
export const SealCheck = withWeight(SealCheckIcon, 'fill', 'SealCheck');
export const ShieldAlert = withWeight(ShieldWarningIcon, 'duotone', 'ShieldAlert');
export const Trash2 = withWeight(TrashIcon, 'duotone', 'Trash2');
export const Star = withWeight(StarIcon, 'duotone', 'Star');
export const StarFill = withWeight(StarIcon, 'fill', 'StarFill');
export const Person = withWeight(UserIcon, 'fill', 'Person');
export const AtSign = withWeight(AtIcon, 'bold', 'AtSign');
export const Pencil = withWeight(PencilSimpleIcon, 'duotone', 'Pencil');
export const UserPlus = withWeight(UserPlusIcon, 'duotone', 'UserPlus');
export const HandCoins = withWeight(HandCoinsIcon, 'duotone', 'HandCoins');
export const LinkIcon = withWeight(LinkSimpleIcon, 'bold', 'LinkIcon');
export const WhatsApp = withWeight(WhatsappLogoIcon, 'fill', 'WhatsApp');

// Icônes en ligne (bold : lisibles en petit)
export const ArrowRight = withWeight(ArrowRightIcon, 'bold', 'ArrowRight');
export const ArrowUpRight = withWeight(ArrowUpRightIcon, 'bold', 'ArrowUpRight');
export const ArrowDownLeft = withWeight(ArrowDownLeftIcon, 'bold', 'ArrowDownLeft');
export const ArrowDownUp = withWeight(ArrowsDownUpIcon, 'bold', 'ArrowDownUp');
export const ChevronLeft = withWeight(CaretLeftIcon, 'bold', 'ChevronLeft');
export const ChevronRight = withWeight(CaretRightIcon, 'bold', 'ChevronRight');
export const Check = withWeight(CheckIcon, 'bold', 'Check');
export const X = withWeight(XIcon, 'bold', 'X');
export const Plus = withWeight(PlusIcon, 'bold', 'Plus');
export const Copy = withWeight(CopyIcon, 'bold', 'Copy');
export const ExternalLink = withWeight(ArrowSquareOutIcon, 'bold', 'ExternalLink');
export const Share2 = withWeight(ExportIcon, 'bold', 'Share2');
export const RotateCcw = withWeight(ArrowCounterClockwiseIcon, 'bold', 'RotateCcw');
export const RefreshCw = withWeight(ArrowsClockwiseIcon, 'bold', 'RefreshCw');
export const Delete = withWeight(BackspaceIcon, 'duotone', 'Delete');
export const Eye = withWeight(EyeIcon, 'duotone', 'Eye');
export const EyeOff = withWeight(EyeSlashIcon, 'duotone', 'EyeOff');
export const Info = withWeight(InfoIcon, 'fill', 'Info');
export const CircleCheck = withWeight(CheckCircleIcon, 'fill', 'CircleCheck');
export const CircleAlert = withWeight(WarningCircleIcon, 'fill', 'CircleAlert');
export const TriangleAlert = withWeight(WarningIcon, 'duotone', 'TriangleAlert');

/** Variante pleine (onglet actif, etc.). */
export const FILLED: Partial<Record<string, AppIcon>> = {
  home: withWeight(HouseIcon, 'fill', 'HouseFill'),
  history: withWeight(ClockCounterClockwiseIcon, 'bold', 'HistoryBold'),
  send: withWeight(PaperPlaneTiltIcon, 'fill', 'SendFill'),
  pay: withWeight(ScanIcon, 'bold', 'ScanBold'),
  profile: withWeight(UserCircleIcon, 'fill', 'UserFill'),
};

// Tableau de bord admin
export const ChartBars = withWeight(ChartBarIcon, 'duotone', 'ChartBar');
export const ClipboardText = withWeight(ClipboardTextIcon, 'duotone', 'ClipboardText');
export const DownloadSimple = withWeight(DownloadSimpleIcon, 'duotone', 'DownloadSimple');
export const Gauge = withWeight(GaugeIcon, 'duotone', 'Gauge');
export const HardDrives = withWeight(HardDrivesIcon, 'duotone', 'HardDrives');
export const ListBullets = withWeight(ListBulletsIcon, 'duotone', 'ListBullets');
export const Search = withWeight(MagnifyingGlassIcon, 'duotone', 'MagnifyingGlass');
export const Receipt = withWeight(ReceiptIcon, 'duotone', 'Receipt');
export const Snowflake = withWeight(SnowflakeIcon, 'duotone', 'Snowflake');
export const UsersThree = withWeight(UsersThreeIcon, 'duotone', 'UsersThree');
export const Vault = withWeight(VaultIcon, 'duotone', 'Vault');
export const SidebarSimple = withWeight(SidebarSimpleIcon, 'duotone', 'SidebarSimple');
export const Megaphone = withWeight(MegaphoneIcon, 'duotone', 'Megaphone');
export const Ticket = withWeight(TicketIcon, 'duotone', 'Ticket');
export const Sliders = withWeight(SlidersHorizontalIcon, 'duotone', 'SlidersHorizontal');
export const Power = withWeight(PowerIcon, 'bold', 'Power');
export const Pulse = withWeight(PulseIcon, 'duotone', 'Pulse');
export const Database = withWeight(DatabaseIcon, 'duotone', 'Database');
export const Siren = withWeight(SirenIcon, 'duotone', 'Siren');
export const MenuIcon = withWeight(ListIcon, 'bold', 'List');
