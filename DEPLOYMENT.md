# Papertrail · TEA Assessment Studio — Vercel Deployment Guide

Follow this step-by-step guide to deploy your institutional Student Assessment & Mock Exam Interface to Vercel with zero errors.

---

### Prerequisites
1. A **GitHub** account with your Papertrail repository pushed.
2. A **Vercel** account (free tier or team).
3. A valid **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/).

---

### Step 1: Push Project to GitHub
Ensure all your latest changes are committed and pushed to your GitHub repository:
\`\`\`bash
git status
git add .
git commit -m "Ready for Vercel deployment"
git push origin main
\`\`\`

---

### Step 2: Import into Vercel
1. Log in to [Vercel Dashboard](https://vercel.com/).
2. Click **Add New…** -> **Project**.
3. Import your Papertrail GitHub repository.
4. In the Project Configuration settings:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `./` (or leave default root)
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`

---

### Step 3: Configure Environment Variables
Before clicking Deploy, expand **Environment Variables** and add your AI credentials:
- **Variable Name**: `VITE_GEMINI_API_KEY` (and `GEMINI_API_KEY` for server-side endpoints if running full-stack).
- **Value**: Your actual Gemini API key (`AIzaSy...`).
- **Target Environments**: Check **Production**, **Preview**, and **Development**.

---

### Step 4: Deploy & Client-Side Routing
1. Click **Deploy**. Vercel will run `npm run build` and bundle your application.
2. The `vercel.json` file in the root directory automatically routes all requests to `index.html`, ensuring clean client-side navigation without 404 errors on refresh.
3. Once deployed, open your live Vercel URL and test the Pre-Exam Lobby, vertical navigation sidebar, countdown timer pulse animation, and AI TEA rubric generator.

---

### Troubleshooting
- **Blank Screen on Refresh**: Verify that `vercel.json` is present in your project root with the correct SPA rewrite rules.
- **AI Key Missing Error**: Ensure `VITE_GEMINI_API_KEY` or `GEMINI_API_KEY` is added in Vercel project settings under **Settings > Environment Variables**, then trigger a redeploy.
