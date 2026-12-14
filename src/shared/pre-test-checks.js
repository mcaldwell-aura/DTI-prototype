(() => {
  window.DTIPreTestChecks = {
    documents: [
      ['registration', 'Applicant provided a valid registration proof for the present vehicle.'],
      ['insurance', 'Applicant provided a valid insurance proof for the present vehicle.']
    ],
    checklists: [
      { id: 'understanding', label: 'Basic understanding', items: [
        ['understanding-stop', 'Stop'],
        ['understanding-slow-down', 'Slow down'],
        ['understanding-straight', 'Drive straight ahead'],
        ['understanding-lanes', 'Change lanes left / right'],
        ['understanding-turn', 'Turn left / right at the next street'],
        ['understanding-corner', 'Corner stop sign or traffic light'],
        ['understanding-speedometer', 'Does your speedometer work?'],
        ['understanding-seat-belt', 'Does your seat belt work?']
      ] },
      { id: 'inspection', label: 'Vehicle inspection', items: [
        ['tires', 'Tire condition check'],
        ['inspection-speedometer', 'Speedometer'],
        ['mirrors', 'Two operational mirrors'],
        ['horn', 'Working horn'],
        ['brake', 'All brake lights working'],
        ['inspection-interior', 'Vehicle interior clear'],
        ['inspection-windows', 'Driver/passenger windows operational'],
        ['signals', 'Front/back turn signals'],
        ['inspection-windshield', 'No obstruction on windshield'],
        ['belts', 'Seat belts work'],
        ['inspection-doors', 'Driver/passenger door operational'],
        ['inspection-fuel-battery', 'Low fuel / battery']
      ] }
    ]
  };
})();
