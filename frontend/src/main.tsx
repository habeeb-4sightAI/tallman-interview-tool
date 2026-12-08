import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter, Route, Routes } from "react-router"

import "./index.css"
import { Toaster } from "@/components/ui/toast"
import {
  AdminCompare,
  AdminOverview,
  AdminRep,
  AdminShell,
} from "@/pages/admin"
import { AdminPrompt, AdminQuestions } from "@/pages/admin-questions"
import { AdminSettings } from "@/pages/admin-settings"
import { AdminSummaries } from "@/pages/admin-summaries"
import { SetPasswordPage, SignInPage } from "@/pages/auth"
import { HomePage } from "@/pages/home"
import { InterviewPage } from "@/pages/interview"
import { Notice } from "@/pages/notice"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<SignInPage />} />
        <Route path="/i/:token" element={<SetPasswordPage />} />
        <Route path="/home" element={<HomePage />} />
        <Route path="/s/:sessionId" element={<InterviewPage />} />
        <Route path="/admin" element={<AdminShell />}>
          <Route index element={<AdminOverview />} />
          <Route path="rep/:repId" element={<AdminRep />} />
          <Route path="compare" element={<AdminCompare />} />
          <Route path="questions" element={<AdminQuestions />} />
          <Route path="summaries" element={<AdminSummaries />} />
          <Route path="prompt" element={<AdminPrompt />} />
          <Route path="settings" element={<AdminSettings />} />
        </Route>
        <Route
          path="*"
          element={
            <Notice
              title="This page doesn’t exist."
              body="Check the link, or ask the project team for a new one."
            />
          }
        />
      </Routes>
    </BrowserRouter>
    <Toaster />
  </StrictMode>
)
