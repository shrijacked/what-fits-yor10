# What fits on this plot

A browser tool for one Bangkok zone: **ย.10**, high-density residential, in the comprehensive plan that is in force.

Draw a plot, click the edge that faces the road, set the road width, and choose a condo or a house. The page shows the rules that cut the building, the volume those rules allow, and two schemes that fit, each with a pass/fail checklist. The outline can be any simple shape, including an L, and it can cross from one ย.10 subzone into another. The surrounding buildings are OpenStreetMap.

Live: https://what-fits-yor10.vercel.app

## Run

```bash
bun install
bun run test
bun run dev
```

Open the local URL Vite prints. Use **Sample** inside the brown zone, or draw your own. Switch **Building type** between Condo and House.

## The calls that are written down

- Floor area and open space are zone ย.10 in the Bangkok Comprehensive Plan B.E. 2556: FAR 8, open space 4% of built floor area, and half of that yard permeable. The March 2026 ordinance changed factory permissions. It did not change these ratios. The 4th-revision draft is not the law.
- The city-plan layer records no separate front, side, or rear setback for ย.10, and no fixed height cap.
- A condo is treated as a building over 8 metres. Front setback is Ministerial Regulation 55, clause 41, second paragraph. Side and rear are 3 metres, clause 50, because it has windows and is over 9 metres. Above 23 metres the clause states no larger distance. The same 3 metres is labeled on the page as an assumption.
- A house is kept at or under 8 metres and at most two storeys, so the tall-building front setback does not apply. On a road of 6 metres or more, clause 41's first sentence requires no front setback. Side and rear are 2 metres, clause 50, for a building at or under 9 metres with windows.
- Height at a point is twice the distance to the far side of the road, clause 44. The far side is taken as a straight line, one road-width outside the clicked edge.
- Open space must also be 30% of the largest floor, clause 33.
- Floor-to-floor height defaults to 3.2 metres. That is an assumption, shown on the page.

Zone outlines are the 13 subzones coded ย.10 from the Bangkok City Planning Department map service for the 2556 plan.
