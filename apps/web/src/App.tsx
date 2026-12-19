import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router';
import { AppShell, BareShell } from './app/AppShell';
import { RedirectIfAuthed, RequireAuth, RequireWallet } from './app/guards';
import { MaintenanceGate } from './app/PlatformNotices';
import { ToastProvider } from './design-system';
import { CreatePin } from './pages/auth/CreatePin';
import { Login } from './pages/auth/Login';
import { Onboarding } from './pages/auth/Onboarding';
import { Otp } from './pages/auth/Otp';
import { DesignSystem } from './pages/design/DesignSystem';
import { History } from './pages/history/History';
import { Home } from './pages/home/Home';
import { Pay } from './pages/pay/Pay';
import { ChangePin } from './pages/profile/ChangePin';
import { EditProfile, SetupProfile } from './pages/profile/EditProfile';
import { Favorites } from './pages/favorites/Favorites';
import { MerchantMode } from './pages/profile/MerchantMode';
import { Profile } from './pages/profile/Profile';
import { Receive } from './pages/receive/Receive';
import { PayLink } from './pages/request/PayLink';
import { RequestDetail } from './pages/request/RequestDetail';
import { RequestNew } from './pages/request/RequestNew';
import { Requests } from './pages/request/Requests';
import { SendAmount } from './pages/send/SendAmount';
import { SendProgress } from './pages/send/SendProgress';
import { SendRecipient } from './pages/send/SendRecipient';
import { TransferReturn } from './pages/send/TransferReturn';
import { WalletHome } from './pages/wallet/Wallet';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminAlerts } from './pages/admin/Alerts';
import { AdminControls } from './pages/admin/Controls';
import { AdminExpenses } from './pages/admin/Expenses';
import { AdminGrowth } from './pages/admin/Growth';
import { AdminOverview } from './pages/admin/Overview';
import { AdminPricing } from './pages/admin/Pricing';
import { AdminAudit, AdminSystem } from './pages/admin/System';
import { AdminTransactions } from './pages/admin/Transactions';
import { AdminTreasury } from './pages/admin/Treasury';
import { AdminUsers } from './pages/admin/Users';
import { WalletProgress } from './pages/wallet/WalletProgress';
import { WalletRecharge } from './pages/wallet/WalletRecharge';
import { WalletSend } from './pages/wallet/WalletSend';
import { WalletWithdraw } from './pages/wallet/WalletWithdraw';
import { AuthProvider, useAuth } from './state/auth';
import { SendFlowProvider } from './state/sendFlow';
import { Splash } from './app/guards';

function PinGate() {
  const { status, me } = useAuth();
  if (status === 'loading') return <Splash />;
  if (status === 'anonymous') return <Navigate to="/connexion" replace />;
  // PIN créé : nouvel utilisateur sans pseudo → étape « Votre profil ».
  if (status === 'authenticated') return <Navigate to={me?.username ? '/' : '/connexion/profil'} replace />;
  return <CreatePin />;
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <SendFlowProvider>
            <Routes>
              <Route element={<BareShell />}>
                <Route element={<RedirectIfAuthed><Outlet /></RedirectIfAuthed>}>
                  <Route path="/bienvenue" element={<Onboarding />} />
                  <Route path="/connexion" element={<Login />} />
                  <Route path="/connexion/code" element={<Otp />} />
                </Route>
                <Route path="/connexion/pin" element={<PinGate />} />
                <Route path="/connexion/profil" element={<RequireAuth><SetupProfile /></RequireAuth>} />
                {/* Lien « Payez-moi » : public, avec ou sans compte */}
                <Route path="/p/:code" element={<MaintenanceGate><PayLink /></MaintenanceGate>} />
              </Route>
              <Route element={<RequireAuth><MaintenanceGate><AppShell /></MaintenanceGate></RequireAuth>}>
                <Route index element={<Home />} />
                <Route path="/envoyer" element={<SendRecipient />} />
                <Route path="/envoyer/montant" element={<SendAmount />} />
                <Route path="/envoyer/suivi/:id" element={<SendProgress />} />
                <Route path="/transfers/return" element={<TransferReturn />} />
                <Route path="/historique" element={<History />} />
                <Route path="/portefeuille" element={<RequireWallet><WalletHome /></RequireWallet>} />
                <Route path="/portefeuille/recharger" element={<RequireWallet><WalletRecharge /></RequireWallet>} />
                <Route path="/portefeuille/envoyer" element={<RequireWallet><WalletSend /></RequireWallet>} />
                <Route path="/portefeuille/retirer" element={<RequireWallet><WalletWithdraw /></RequireWallet>} />
                <Route path="/portefeuille/suivi/:id" element={<RequireWallet><WalletProgress /></RequireWallet>} />
                <Route path="/recevoir" element={<Receive />} />
                <Route path="/demander" element={<Requests />} />
                <Route path="/demander/nouvelle" element={<RequestNew />} />
                <Route path="/demander/:id" element={<RequestDetail />} />
                <Route path="/payer" element={<Pay />} />
                <Route path="/profil" element={<Profile />} />
                <Route path="/profil/modifier" element={<EditProfile />} />
                <Route path="/favoris" element={<Favorites />} />
                <Route path="/profil/pin" element={<ChangePin />} />
                <Route path="/profil/marchand" element={<MerchantMode />} />
                <Route path="/design" element={<DesignSystem />} />
              </Route>
              {/* Tableau de bord admin : son propre cadre (large), réservé aux administrateurs */}
              <Route path="/admin" element={<RequireAuth><AdminLayout /></RequireAuth>}>
                <Route index element={<AdminOverview />} />
                <Route path="tresorerie" element={<AdminTreasury />} />
                <Route path="couts" element={<AdminExpenses />} />
                <Route path="transactions" element={<AdminTransactions />} />
                <Route path="utilisateurs" element={<AdminUsers />} />
                <Route path="systeme" element={<AdminSystem />} />
                <Route path="journal" element={<AdminAudit />} />
                <Route path="alertes" element={<AdminAlerts />} />
                <Route path="controles" element={<AdminControls />} />
                <Route path="tarifs" element={<AdminPricing />} />
                <Route path="croissance" element={<AdminGrowth />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </SendFlowProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
