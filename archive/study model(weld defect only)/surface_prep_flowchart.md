
%%{init: {"flowchart": {"curve": "linear", "nodeSpacing": 40, "rankSpacing": 45}}}%%
flowchart TD
    S([작업 시작]) --> A["환경 인식 및 작업량 산출<br/>YOLO · OpenCV"]

    A --> B{"슬래그 존재?"}
    B -->|Yes| C["슬래그 치핑 및 박리<br/>도구: 치핑 해머 · 니들 스케일러<br/>경로: 면형 반복 작업"]
    C --> D["재인식 및 검사"]
    D -.-> B

    B -->|No| E{"스패터 존재?"}
    E -->|Yes| F["스패터 긁기 및 국소 연삭<br/>도구: 스크레이퍼 · 그라인더<br/>경로: 점형 국소 작업"]
    F --> G["재인식 및 검사"]
    G -.-> E

    E -->|No| H{"비드 정리 필요?"}
    H -->|Yes| I["용접 비드 돌출부 연삭<br/>도구: 디스크 그라인더<br/>경로: 선형 추종 작업"]
    I --> J["재인식 및 검사"]
    J -.-> H

    H -->|No| M([작업 완료])

    classDef process fill:#eaf2fa,stroke:#7599bd,color:#173b67
    classDef decision fill:#ffffff,stroke:#7599bd,color:#173b67
    classDef inspection fill:#eaf4f3,stroke:#75a6a0,color:#285f59
    classDef finish fill:#e8f3e9,stroke:#83ac89,color:#315c36

    class A,C,F,I process
    class B,E,H decision
    class D,G,J inspection
    class S,M finish
