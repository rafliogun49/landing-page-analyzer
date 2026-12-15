# Landing Page Analyzer

Analyzes a business's landing page and tells the owner what stops visitors from taking the page's one intended action, and how to fix it.

## The page

**Landing Page**:
A web page, given by its URL, built to get a visitor to take one **Primary Action**. Homepages, campaign pages and product pages all count.
_Avoid_: Website, site, URL (when you mean the page itself)

**Primary Action**:
The single action the **Landing Page** wants a visitor to take, such as booking a call, buying or signing up. Inferred before anything is judged.
_Avoid_: Goal, conversion, CTA (a CTA is an element that asks for the Primary Action)

**Section**:
A named region of the **Landing Page** where **Evidence** is found, such as Hero, Primary CTA, Pricing, Testimonials or Footer.
_Avoid_: Block, area, component

## The result

**Analysis**:
One run of the analyzer on one **Landing Page**, producing either a **Score**, a **Page Summary** and **Issues**, or an **Unreadable** verdict.
_Avoid_: Report, audit, scan

**Score**:
The overall 0–100 rating of a **Landing Page**, combined from its **Criterion** ratings with fixed weights.
_Avoid_: Grade, rating (for the overall number)

**Criterion**:
One fixed dimension of the scoring rubric, such as offer clarity or trust, rated 1–5 with a one-line reason.
_Avoid_: Metric, category, factor

**Page Summary**:
A short description of what the **Landing Page** offers, who it is for, and its **Primary Action**.
_Avoid_: Overview, description

**Issue**:
Something on the **Landing Page** that could stop a visitor from taking the **Primary Action**. It carries **Evidence**, why it matters, and a **Fix**. Each **Analysis** has 3–5.
_Avoid_: Problem, finding, recommendation

**Evidence**:
A quote copied word for word from the **Landing Page**, together with its **Section**, that pins an **Issue** to the exact part of the page.
_Avoid_: Reference, location, snippet

**Visual Read**:
A written account of how the **Landing Page** looks, based on its screenshot: the first-screen impression, how prominent the CTA is, visual hierarchy, contrast and clutter. It feeds the **Analysis**, but it isn't shown as an **Issue** by itself.
_Avoid_: Visual analysis, design review, vision output

**Fix**:
The concrete change to the **Landing Page** suggested to resolve one **Issue**.
_Avoid_: Suggestion, recommendation, solution

**Unreadable**:
The verdict of an **Analysis** whose page couldn't be loaded or had too little content to judge. It is reported with a reason and never comes with a **Score**.
_Avoid_: Error, failed, invalid
