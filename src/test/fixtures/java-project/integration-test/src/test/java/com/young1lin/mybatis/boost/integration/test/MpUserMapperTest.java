package com.young1lin.mybatis.boost.integration.test;

import com.young1lin.mybatis.boost.integration.test.domain.MpUser;
import com.young1lin.mybatis.boost.integration.test.mapper.MpUserMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
class MpUserMapperTest {

    @Autowired
    private MpUserMapper mpUserMapper;

    @Test
    void inheritedBaseMapperMethodQueriesH2() {
        // selectList is inherited from BaseMapper (not declared in MpUserMapper).
        // data.sql seeds 3 user rows.
        List<MpUser> rows = mpUserMapper.selectList(null);
        assertThat(rows).isNotEmpty();
    }
}
