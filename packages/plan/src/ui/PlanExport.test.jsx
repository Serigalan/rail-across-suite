import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import PlanExport from './PlanExport.jsx'

describe('the plan export dialog', () => {
  it('opens the title block on a page of its own, saying how much of it is filled in', () => {
    const html = renderToStaticMarkup(<PlanExport record={{ tracks: [] }} saveHeader={() => true} language="de" />)
    expect(html).toContain('Schriftfeld ausfüllen …')
    expect(html).toContain('0 von 3')
    // Its fields are not on the plan's page.
    expect(html).not.toContain('Gezeichnet')
  })

  it('only shows the title block where it cannot be changed', () => {
    const html = renderToStaticMarkup(<PlanExport record={{ tracks: [] }} language="de" />)
    expect(html).not.toContain('Schriftfeld ausfüllen')
    expect(html).toContain('nur angesehen')
  })
})
