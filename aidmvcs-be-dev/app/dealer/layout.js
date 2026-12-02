"use client";
import { UserProvider } from "./context/UserContext";

import { useSidebar } from "../hooks/useSidebar";
import Sidebar from "./components/Sidebar";
import AiPausedBanner from "../components/AiPausedBanner";
import ViewAsBanner from "./components/ViewAsBanner";
import AwayBackPrompt from "./components/AwayBackPrompt";
import PageGuard from "./components/PageGuard";
import Topbar from "./components/Topbar";
import { PermissionsProvider } from '../hooks/PermissionsContext';
import "../styles.css";

export default function AdminLayout({ children }) {

  const [isOpen, toggleSidebar, closeSidebar, openSidebar] = useSidebar();

  return (
    <div className="main-wrapper">
        <UserProvider>
          <PermissionsProvider>
            <Topbar toggleSidebar={toggleSidebar} />
            <Sidebar isOpen={isOpen} onClose={closeSidebar} onOpen={openSidebar} />
            <div className={`content_main ${isOpen ? "shifted" : ""}`}>
              <ViewAsBanner />
              <AwayBackPrompt />
              <AiPausedBanner />
              <PageGuard>{children}</PageGuard>
            </div>
          </PermissionsProvider>
        </UserProvider>
    </div>
  );
}